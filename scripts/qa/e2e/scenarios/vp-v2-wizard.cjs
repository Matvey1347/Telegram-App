const { ORIGIN, assert, eventually } = require('../lib/harness.cjs');

/** One ready post and one default link per channel, so the post step has something to offer. */
async function seedPosts({ db, workspaceId, channels }) {
  for (const channel of channels) {
    const link = await db.telegramInviteLink.create({ data: { workspaceId, telegramChannelId: channel.id, name: channel.title + ' link', url: 'https://t.me/+' + channel.id } });
    await db.promo.create({ data: { workspaceId, telegramChannelId: channel.id, title: channel.title + ' post', text: 'Join {{invite_link}}', status: 'active', defaultInviteLinkId: link.id } });
    await db.telegramChannel.update({ where: { id: channel.id }, data: { defaultInviteLinkId: link.id } });
  }
}

module.exports = {
  seedPosts,
  slug: 'vp-v2', fixtures: { adProducts: false },
  name: 'New design: the promotion window saves an unfinished VP as a draft and sends own channels to the schedule',
  async run(ctx) {
    const { page, channels: [alpha, beta] } = ctx;
    await seedPosts(ctx);
    await page.context().addCookies([{ name: 'nexeloq-design-choice', value: 'v2.light', url: ORIGIN }]);
    const button = (name) => page.getByRole('button', { name, exact: true });
    // A new step ignores taps for a moment, so a double tap on "Next" never answers it.
    const tap = async (target) => { await page.waitForTimeout(400); await target.click(); };
    const next = (name) => tap(button(name));
    const pick = (channel) => tap(page.getByRole('checkbox', { name: channel.title }));
    const question = (name) => page.getByRole('heading', { name }).waitFor();

    await page.goto(ORIGIN + '/ad-campaigns?section=mutual-promotion&create-new=mutual-promotion');
    await question('Who is the partner?');
    const partner = 'partner_' + ctx.marker.split('-').pop();
    await page.getByLabel('Partner', { exact: true }).fill('@' + partner);
    await next('Next');
    // Promos are added one by one: a channel, then its ready promo; the default link arrives by itself.
    await question('What does the partner advertise?');
    await tap(page.getByRole('button', { name: /Add a promo/ }));
    await next(beta.title);
    await tap(page.getByRole('radio', { name: beta.title + ' post' }));
    await page.getByRole('button', { name: new RegExp(beta.title + ' link') }).waitFor();
    await next('Next');
    // My channels, the day and the time of the partner post are asked together with the post itself.
    await question('What goes out on my side and when?');
    await tap(page.getByRole('button', { name: /Choose my channels/ }));
    await pick(alpha);
    await next('Done');
    // Leaving the post for later is an answer of its own: without one the window asks for it.
    await next('Next');
    await page.getByRole('alert').getByText('Add the post or choose “Add later”.').waitFor();
    await tap(page.getByRole('button', { name: /^Add the post for this placement/ }));
    await tap(page.getByRole('radio', { name: /Add later/ }));
    await next('Next');
    await page.getByText(/Missing: the partner post\./).waitFor();
    await next('Save as a draft');
    const [draft] = await eventually(() => ctx.db.crossPromotionPlan.findMany({ where: { workspaceId: ctx.workspaceId } }), (rows) => rows.length === 1, 'the draft');
    assert.equal(draft.status, 'DRAFT');
    assert.equal(draft.kind, 'DIRECT_MUTUAL');
    assert.ok(draft.title.includes(partner), 'the title carries the partner');
    assert.deepEqual(draft.publicationPost.formDraft.publisherIds, [alpha.id]);
    assert.equal(draft.publicationPost.formDraft.targets[0].telegramChannelId, beta.id);

    // The draft continues in the same window.
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await page.getByRole('tab', { name: /^Draft/ }).click();
    await button('Open promotion ' + draft.title).click();
    await question('Review');
    await next('Edit Mutual promotion');
    assert.equal(await page.getByLabel('Partner', { exact: true }).inputValue(), '@' + partner);
    // An edit of the draft stays the same draft: nothing is scheduled by saving it.
    await page.getByLabel('Partner', { exact: true }).fill('@' + partner + 'x');
    await next('Done');
    await next('Save as a draft');
    const [edited] = await eventually(() => ctx.db.crossPromotionPlan.findMany({ where: { workspaceId: ctx.workspaceId } }),
      (rows) => rows[0]?.publicationPost.formDraft.partnerTelegram === '@' + partner + 'x', 'the edited draft');
    assert.equal(edited.id, draft.id);
    assert.equal(edited.status, 'DRAFT');
    assert.equal(await ctx.db.crossPromotionPlan.count({ where: { workspaceId: ctx.workspaceId } }), 1);
    assert.equal(await ctx.db.workspaceJob.count({ where: { workspaceId: ctx.workspaceId } }), 0);
    await page.getByRole('dialog').waitFor({ state: 'detached' });

    await page.goto(ORIGIN + '/ad-campaigns?section=mutual-promotion&create-new=own-channels');
    await question('What do we advertise?');
    await pick(alpha);
    await next('Next: 1 channel');
    assert.equal(await page.getByRole('checkbox', { name: alpha.title }).count(), 0, 'a channel never advertises itself');
    await pick(beta);
    await next('Next: 1 channel');
    await question('When does it go out?');
    await next('Next');
    await page.getByRole('radio', { name: alpha.title + ' post' }).waitFor();
    await page.getByRole('button', { name: alpha.title + ' link' }).waitFor();
    await next('Next');
    const request = page.waitForRequest((item) => item.method() === 'POST' && /cross-promotion-plans/.test(item.url()));
    await next('Schedule');
    const sent = JSON.stringify((await request).postDataJSON());
    assert.ok(sent.includes('OWN_CHANNELS') && sent.includes('https://t.me/+' + alpha.id), 'the post goes out with the tracking link');
    await eventually(() => ctx.db.workspaceJob.count({ where: { workspaceId: ctx.workspaceId } }), (count) => count === 1, 'one scheduling job');
  },
};
