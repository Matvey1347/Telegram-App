const { ORIGIN, assert } = require('../lib/harness.cjs');

const inHours = (hours) => new Date(Date.now() + hours * 3600000);

module.exports = {
  slug: 'v2-publication-summary', name: 'New design: the publications summary shows every channel at once, at 390 and 1440 px',
  fixtures: { channels: ['Alpha', 'Beta', 'Gamma'], adProducts: false, locale: 'ru' },
  async run({ page, db, workspaceId, readApi, channels: [stocked, partly, empty] }) {
    const member = await db.workspaceMember.findFirstOrThrow({ where: { workspaceId } });
    const post = (telegramChannelId, data) => db.telegramManagedPost.create({
      data: { workspaceId, telegramChannelId, title: 'Fixture', assignedMemberId: member.id, ...data },
    });
    const generate = async (telegramChannelId, textCost) => {
      const { id } = await post(telegramChannelId, { status: 'DRAFT' });
      await db.telegramAiPostingGeneration.create({ data: {
        workspaceId, telegramChannelId, managedPostId: id, settingsVersion: 1, attempts: 1, ideaSources: [], modelUsage: [],
        planningCost: 0, textCost, imageCost: '0.04', reviewCost: 0,
      } });
    };
    for (const [index, title] of ['Морские рецепты и заметки о путешествиях по побережью', 'Тихий сад', 'Записки часовщика'].entries())
      await db.telegramChannel.update({ where: { id: [stocked, partly, empty][index].id }, data: { title, currentSubscribersCount: 9000 - index } });
    await generate(stocked.id, '0.0134');
    await generate(stocked.id, '0.0134');
    await generate(partly.id, null);
    const bot = { status: 'SCHEDULED', scheduleMode: 'LOCAL', botOnlySchedule: true, sourceType: 'BOT', sourceId: 'system-bot' };
    for (let day = 3; day < 15; day++) await post(stocked.id, { ...bot, scheduledAt: inHours(day * 24) });
    await post(stocked.id, { status: 'SCHEDULED', scheduleMode: 'TELEGRAM_NATIVE', sourceType: 'MTPROTO', scheduledAt: inHours(24 * 40) });
    for (const day of [20, 21]) await post(empty.id, { status: 'SCHEDULED', scheduledAt: inHours(day * 24) });

    await page.context().addCookies([{ name: 'nexeloq-design-choice', value: 'v2.light', url: ORIGIN }]);
    const rows = page.getByRole('listitem').filter({ hasText: 'Через бота' });
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${ORIGIN}/telegram-posts`);
      await page.getByRole('link', { name: 'Сводка', exact: true }).click({ timeout: 60000 });
      await rows.first().waitFor({ timeout: 60000 });
      const [first, second, third] = await rows.allTextContents();
      assert.match(first, /^.*Морские рецепты.*Черновики 2Через бота 12 до \d+ \p{L}+ ещё 1 в самом TelegramЦена поста, 30 дней 0,0534\s\$$/u);
      assert.match(second, /Тихий сад.*Через бота нет.*не у всех постов есть цена$/u);
      assert.match(third, /Записки часовщика.*Черновики нетЧерез бота нет ещё 2 без отправителяЦена.*нет данных$/u);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(wide <= width, `the page is ${wide}px wide at ${width}px`);
    }
    const costs = await readApi(`/telegram-channels/${stocked.id}/ai-posting/autopilot/costs`);
    assert.equal(costs.costPerReadyPost, '0.0534', 'the AI Posting page has the same price');
    await rows.first().getByRole('link').click();
    await page.waitForURL(new RegExp(`/telegram-posts/${stocked.id}/editor`), { timeout: 60000 });
  },
};
