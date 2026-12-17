const { ORIGIN, assert, eventually } = require('../lib/harness.cjs');

const plans = (ctx) => ctx.db.crossPromotionPlan.findMany({ where: { workspaceId: ctx.workspaceId } });
const postInput = (page) => page.getByPlaceholder('Write or edit the Telegram post…');

const openDraft = (page, title) => page.getByRole('button', { name: 'Open promotion ' + title, exact: true });

async function reloadDraft(page, title) {
  // Drop the read cache so reopening uses the server's copy of the draft.
  await page.evaluate(() => localStorage.removeItem('telegram-system-react-query-cache'));
  await page.reload();
  await page.getByRole('tab', { name: /^Draft/ }).click();
  await openDraft(page, title).click();
  await postInput(page).waitFor();
}

module.exports = {
  // No ad products: avoids per-channel format pickers the VP form would require.
  slug: 'vp', fixtures: { adProducts: false },
  name: 'VP: reject an incomplete update and save edits to the existing draft',
  async run(ctx) {
    const { page } = ctx;
    const text = 'E2E post ' + ctx.marker;
    await page.goto(ORIGIN + '/ad-campaigns?section=mutual-promotion');
    await page.getByRole('button', { name: /New placement/ }).first().click();
    await page.getByRole('button', { name: 'Mutual promotion' }).click();
    await page.getByRole('button', { name: 'Create new' }).click();
    await page.getByText('New Direct VP', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Channels for partner posts' }).click();
    await page.getByText(ctx.channels[0].title, { exact: true }).last().click();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Write manually' }).click();
    assert.equal(await page.getByLabel('Promotion title').count(), 0, 'the title field is gone');
    await page.getByLabel('Telegram username').fill('partner_' + ctx.marker.split('-').pop());
    await postInput(page).fill(text);
    await page.getByRole('button', { name: 'Save draft' }).click();

    const [created] = await eventually(() => plans(ctx), (rows) => rows.length === 1, 'VP draft saved');
    const title = created.title;
    assert.ok(title.includes('partner_' + ctx.marker.split('-').pop()), 'auto title carries the partner');
    assert.equal(created.kind, 'DIRECT_MUTUAL');
    assert.equal(created.status, 'DRAFT');
    assert.deepEqual(created.publisherChannelIds, [ctx.channels[0].id]);
    assert.equal(created.publicationPost.text, text);

    // Reopen from the Draft tab: the form must come back with the saved values.
    await page.getByRole('tab', { name: /^Draft/ }).click();
    await openDraft(page, title).click();
    assert.equal(await postInput(page).inputValue(), text);
    await page.getByText(ctx.channels[0].title, { exact: true }).first().waitFor();

    await postInput(page).fill('');
    await page.getByRole('button', { name: 'Update', exact: true }).click();
    await page.getByText(/Fix the highlighted fields before saving/).waitFor();

    await reloadDraft(page, title);
    assert.equal(await postInput(page).inputValue(), text);

    const [persisted, duplicate] = await plans(ctx);
    assert.equal(duplicate, undefined, 'the rejected edit must not create a second plan');
    assert.equal(persisted.id, created.id);
    assert.equal(persisted.revision, created.revision, 'the rejected edit must not write the draft');
    assert.equal(persisted.status, 'DRAFT');
    assert.deepEqual(persisted.placementPostIds, []);

    const editedText = text + ' revised';
    await postInput(page).fill(editedText);
    await page.getByRole('button', { name: 'Save draft', exact: true }).click();
    await postInput(page).waitFor({ state: 'hidden' });

    await reloadDraft(page, title);
    assert.equal(await postInput(page).inputValue(), editedText);

    const savedPlans = await plans(ctx);
    assert.equal(savedPlans.length, 1, 'saving an edit must preserve a single plan');
    const [saved] = savedPlans;
    assert.equal(saved.id, created.id);
    assert.equal(saved.status, 'DRAFT');
    assert.equal(saved.title, title, 'editing keeps the stored title');
    assert.equal(saved.publicationPost.text, editedText);
    assert.deepEqual(saved.publisherChannelIds, [ctx.channels[0].id]);
    assert.deepEqual(saved.placementPostIds, []);
    assert.equal(await ctx.db.telegramManagedPost.count({
      where: { workspaceId: ctx.workspaceId },
    }), 0, 'saving a draft must not create placement posts');
    assert.equal(await ctx.db.workspaceJob.count({
      where: { workspaceId: ctx.workspaceId, subjectType: 'CROSS_PROMOTION_PLAN' },
    }), 0, 'saving a draft must not start a scheduling job');
  },
};
