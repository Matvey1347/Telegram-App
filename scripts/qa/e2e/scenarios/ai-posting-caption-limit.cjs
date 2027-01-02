const { API, ORIGIN, assert } = require('../lib/harness.cjs');

const IMAGE = 'data:image/gif;base64,R0lGODlhAQABAIAAAP8AAAAAACwAAAAAAQABAAACAkQBADs=';
const LONG = 'A'.repeat(1100);

module.exports = {
  slug: 'ai-posting-caption-limit',
  name: 'AI Posting review accepts a long illustrated text only when the sender is Premium',
  fixtures: { adProducts: false },
  async run({ page, db, workspaceId, channels, marker }) {
    await page.goto(ORIGIN + '/telegram-posts');

    // Synthetic senders: nothing here can sign in to Telegram.
    const addSender = async (channel, isPremium) => {
      const account = await db.telegramUserAccountIntegration.create({ data: {
        workspaceId, label: marker + (isPremium ? ' premium' : ' regular'), apiId: '0',
        apiHashEncrypted: 'synthetic', apiHashIv: 'synthetic', apiHashAuthTag: 'synthetic',
        sessionEncrypted: 'synthetic', sessionIv: 'synthetic', sessionAuthTag: 'synthetic',
        status: 'connected', isActive: true, mtprotoPublishingEnabled: true,
        isPremium, captionLengthMax: isPremium ? 4096 : 1024, premiumCheckedAt: new Date(), lastCheckedAt: new Date(),
      } });
      await db.telegramChannelSourceAccess.create({ data: {
        workspaceId, channelId: channel.id, sourceId: account.id, sourceType: 'MTPROTO', role: 'OWNER', canPostMessages: true, lastCheckedAt: new Date(),
      } });
      return account;
    };
    const review = async (channel, action, value) => {
      const run = await db.telegramAiPostingTestRun.findFirstOrThrow({ where: { workspaceId, telegramChannelId: channel.id } });
      return page.evaluate(async ({ url, body }) => {
        const response = await fetch(url, {
          method: 'POST', credentials: 'include', body: JSON.stringify(body),
          headers: { 'content-type': 'application/json', 'X-Workspace-Id': localStorage.getItem('selected-workspace-id') },
        });
        return { status: response.status, body: await response.text() };
      }, { url: API + '/telegram-channels/' + channel.id + '/ai-posting/test-runs/' + run.id + '/review', body: { index: 0, expectedVersion: run.version, action, value } });
    };
    const refused = async (channel, label) => {
      const result = await review(channel, 'edit', LONG);
      assert.equal(result.status, 409, label + ': ' + result.status + ' ' + result.body.slice(0, 200));
      assert.match(result.body, /AI_POSTING_EDIT_TEXT_INVALID/, label);
    };
    const accepted = async (channel, action, value, label) => {
      const result = await review(channel, action, value);
      assert.ok(result.status < 300, label + ': ' + result.status + ' ' + result.body.slice(0, 200));
    };

    const [regular, premium] = channels;
    const settings = {};
    for (const channel of channels) {
      settings[channel.id] = await db.telegramAiPostingSettings.create({ data: { workspaceId, telegramChannelId: channel.id, configuration: {} } });
      await db.telegramAiPostingTestRun.create({ data: {
        workspaceId, telegramChannelId: channel.id, requestedCount: 1, settingsVersion: 1, status: 'COMPLETED', failures: [], operations: [], feedback: [],
        // A long editorial assignment used to raise the limit to 4096 for every sender.
        publications: [{ title: 'Post', topic: 'Topic', text: 'Original', imageUrl: IMAGE, mediaReadiness: 'READY', status: 'PENDING', editorialMetadata: { length: { minCharacters: 1200 } } }],
      } });
    }
    await addSender(regular, false);
    const premiumAccount = await addSender(premium, true);

    await refused(regular, 'regular account');
    // 990 + 8 visible characters, over 1024 with the link address.
    await accepted(regular, 'edit', 'A'.repeat(990) + ' [Channel](https://t.me/' + 'a'.repeat(100) + ')', 'regular account, fitting visible text');
    await accepted(regular, 'approve', undefined, 'regular account approval');

    await accepted(premium, 'edit', LONG, 'Premium account');
    await accepted(premium, 'approve', undefined, 'Premium account approval');

    await db.telegramAiPostingSettings.update({ where: { id: settings[premium.id].id }, data: { configuration: { autopilotScheduleViaBot: true } } });
    await refused(premium, 'Premium account, posts go through the bot');

    await db.telegramAiPostingSettings.update({ where: { id: settings[premium.id].id }, data: { configuration: {} } });
    const stale = new Date(Date.now() - 25 * 3600000);
    await db.telegramUserAccountIntegration.update({ where: { id: premiumAccount.id }, data: { premiumCheckedAt: stale, lastCheckedAt: stale } });
    await refused(premium, 'Premium account with stale data');
  },
};
