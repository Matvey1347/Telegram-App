const { ORIGIN, assert, eventually } = require('../lib/harness.cjs');
const { seedPosts } = require('./vp-v2-wizard.cjs');

module.exports = {
  slug: 'vp-v2-later', fixtures: { adProducts: false },
  name: 'New design: a draft with a deferred own post starts, and the post filled later leaves no debt behind',
  async run(ctx) {
    const { page, db, workspaceId, channels: [alpha, beta] } = ctx;
    await seedPosts(ctx);
    await page.context().addCookies([{ name: 'nexeloq-design-choice', value: 'v2.light', url: ORIGIN }]);
    const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
    const tap = async (target) => { await page.waitForTimeout(400); await target.click(); };
    const question = (name) => page.getByRole('heading', { name }).waitFor();
    const plans = () => db.crossPromotionPlan.findMany({ where: { workspaceId }, include: { pendingPlacements: true } });
    const openDebts = ([plan]) => plan.pendingPlacements.filter((item) => !item.resolvedAt && !item.dismissedAt);
    const sent = (method, path) => page.waitForResponse((item) => item.request().method() === method && path.test(new URL(item.url()).pathname));

    await page.goto(ORIGIN + '/ad-campaigns?section=mutual-promotion&create-new=mutual-promotion');
    await question('Who is the partner?');
    await page.getByLabel('Partner', { exact: true }).fill('@partner_' + ctx.marker.split('-').pop());
    await tap(button('Next'));
    await question('What does the partner advertise?');
    await tap(page.getByRole('button', { name: /Add a promo/ }));
    await tap(button(beta.title));
    await tap(page.getByRole('button', { name: /Add later/ }));
    await tap(button('Next'));
    await question('What goes out on my side and when?');
    await tap(page.getByRole('button', { name: /Choose my channels/ }));
    await tap(page.getByRole('checkbox', { name: alpha.title }));
    await tap(button('Done'));
    // Tomorrow or later: the slot of today may already be gone.
    await tap(button('Today').locator('xpath=..').getByRole('button').nth(3));
    await tap(page.getByRole('button', { name: /^Add the post for this placement/ }));
    await tap(page.getByRole('radio', { name: /Add later/ }));
    await tap(button('Next'));
    await tap(button('Save as a draft'));
    const [draft] = await eventually(plans, (rows) => rows.length === 1, 'the draft');
    assert.equal(draft.status, 'DRAFT');
    await page.getByRole('dialog').waitFor({ state: 'detached' });

    // The partner promo is ready now, the own post is still to come: the saved draft starts.
    await page.getByRole('tab', { name: /^Draft/ }).click();
    await button('Open promotion ' + draft.title).click();
    await question('Review');
    await tap(button('Step 2'));
    await tap(page.getByRole('radio', { name: beta.title + ' post' }));
    await tap(button('Step 4'));
    const start = sent('POST', /cross-promotion-plans/);
    await tap(button('Schedule'));
    assert.ok((await start).ok(), 'the start is accepted');
    const started = await eventually(plans, ([plan]) => plan.status === 'SCHEDULED', 'the started promotion');
    assert.equal(started.length, 1);
    assert.equal(started[0].id, draft.id);
    assert.equal(openDebts(started).length, 1);
    assert.deepEqual(started[0].placementPostIds, []);

    // The post is filled in the same window: it comes instead of the debt, not next to it.
    await page.goto(ORIGIN + '/ad-campaigns?section=mutual-promotion');
    await button('Open promotion ' + draft.title).click();
    await tap(page.getByRole('button', { name: /^Edit/ }).first());
    await question('Review');
    await tap(button('Step 3'));
    await tap(page.getByRole('button', { name: /^Add the post for this placement/ }));
    await tap(page.getByRole('radio', { name: /Write here/ }));
    await page.getByPlaceholder('Post text').fill('Own text');
    await tap(button('Step 4'));
    const save = sent('POST', /cross-promotion-plans/);
    await tap(button('Save changes'));
    const saved = await save;
    assert.ok(saved.ok(), 'the change is accepted');
    const payload = saved.request().postDataJSON();
    assert.deepEqual(payload.replacedPendingIds, openDebts(started).map(({ id }) => id));
    assert.equal(payload.publicationPost.publisherPublications[0].post.text, 'Own text');
    const filled = await plans();
    assert.equal(filled.length, 1);
    assert.deepEqual(openDebts(filled), []);
  },
};
