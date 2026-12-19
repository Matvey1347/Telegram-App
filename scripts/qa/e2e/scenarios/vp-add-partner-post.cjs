const { ORIGIN, assert, eventually } = require('../lib/harness.cjs');

const HOUR = 3_600_000;
const post = (text) => ({ title: text, text, imageUrls: [], buttonRows: [] });

/** A started VP: one post already published, one still scheduled in the future. */
async function seedStartedPlan(ctx) {
  const { db, workspaceId, channels } = ctx;
  const [publisher, promoted] = channels;
  const member = await db.workspaceMember.findFirstOrThrow({ where: { workspaceId } });
  const product = await db.telegramAdProduct.findFirstOrThrow({ where: { workspaceId, telegramChannelId: publisher.id } });
  const link = await db.telegramInviteLink.create({
    data: { workspaceId, telegramChannelId: promoted.id, name: ctx.marker + ' link', url: 'https://t.me/+' + ctx.marker.replace(/\W/g, '').slice(0, 14) },
  });
  const now = Date.now();
  const sentAt = new Date(now - 2 * HOUR);
  const nextAt = new Date(now + 3 * HOUR);
  const managed = (title, status, extra) => db.telegramManagedPost.create({
    data: { workspaceId, telegramChannelId: publisher.id, title, text: title, status, assignedMemberId: member.id, ...extra },
  });
  const sent = await managed(ctx.marker + ' sent', 'PUBLISHED', { publishedAt: sentAt, telegramRemoteStatus: 'PUBLISHED', telegramMessageIds: ['1001'] });
  const waiting = await managed(ctx.marker + ' waiting', 'SCHEDULED', { scheduledAt: nextAt });
  const placement = (at) => ({ telegramChannelId: publisher.id, telegramAdProductId: product.id, scheduledAt: at.toISOString(), deleteAt: null, expectedViews: null });
  const publications = [
    { id: 'publisher-1', post: post(ctx.marker + ' first'), placements: [placement(sentAt)] },
    { id: 'publisher-2', post: post(ctx.marker + ' second'), placements: [placement(nextAt)] },
  ];
  const promo = post(ctx.marker + ' promo');
  return db.crossPromotionPlan.create({
    data: {
      workspaceId, kind: 'DIRECT_MUTUAL', status: 'ACTIVE', title: ctx.marker + ' plan', partnerTelegramUsername: '@partner',
      publisherChannelIds: [publisher.id], partnerChannelIds: [],
      targets: [{ telegramChannelId: promoted.id, promoId: null, inviteLinkId: link.id }],
      publicationPost: {
        ...publications[0].post, iconId: null, partnerPostSource: 'CUSTOM',
        publisherPlacements: publications[0].placements, partnerPlacements: [],
        publisherPublications: publications, partnerPublicationPost: promo,
        partnerPublications: [{ id: 'partner-1', target: { telegramChannelId: promoted.id, promoId: null, inviteLinkId: link.id }, post: promo, placements: [] }],
      },
      scheduledAt: sentAt, nextDueAt: nextAt, createdByUserId: member.userId,
      placementPostIds: [
        { telegramChannelId: publisher.id, managedPostId: sent.id, publicationId: 'publisher-1', postGroupId: 'e2e-group' },
        { telegramChannelId: publisher.id, managedPostId: waiting.id, publicationId: 'publisher-2', postGroupId: 'e2e-group' },
      ],
    },
  });
}

const noRawKeys = (text) => assert.doesNotMatch(text, /telegramPosts\.|CROSS_PROMOTION_/, 'the screen must show words, never a translation key or an error code');

module.exports = {
  slug: 'vp-add', fixtures: {},
  name: 'VP: Add partner post and Update on a started VP; refusals are in words, never a key',
  async run(ctx) {
    const { page, db } = ctx;
    const plan = await seedStartedPlan(ctx);
    const requests = [];
    page.on('request', (request) => {
      if (request.url().includes('/cross-promotion-plans/' + plan.id) && request.method() !== 'GET') requests.push(request.method() + ' ' + request.url().split('/api')[1]);
    });
    const open = async () => {
      await page.goto(ORIGIN + '/ad-campaigns?section=mutual-promotion');
      await page.getByRole('tab', { name: /^Active/ }).click();
      await page.getByRole('button', { name: 'Open promotion ' + plan.title, exact: true }).click();
      await page.getByRole('button', { name: 'Add partner post' }).waitFor();
    };
    const timeField = (index) => page.getByText('Time for all').nth(index).locator('xpath=..').locator('input:visible').first();
    const stored = () => db.crossPromotionPlan.findUniqueOrThrow({ where: { id: plan.id } });

    // 1. Moving the still-scheduled post goes through Telegram (one result per
    // channel). Whether the offline workspace accepts it or reports a failure,
    // the screen speaks in words and the save request was made.
    const seeded = await stored();
    const waitingPost = await db.telegramManagedPost.findFirstOrThrow({ where: { workspaceId: ctx.workspaceId, title: ctx.marker + ' waiting' } });
    await open();
    await timeField(1).fill('23:50');
    await page.getByRole('button', { name: 'Update', exact: true }).click();
    await eventually(async () => requests, (list) => list.some((line) => line.startsWith('PATCH ')), 'the move save request');
    await page.waitForTimeout(1500);
    noRawKeys(await page.locator('body').innerText());
    // Step 2 starts from the seeded plan, whatever step 1 did to it.
    await db.crossPromotionPlan.update({
      where: { id: plan.id },
      data: {
        status: seeded.status, publicationPost: seeded.publicationPost, placementPostIds: seeded.placementPostIds,
        scheduledAt: seeded.scheduledAt, nextDueAt: seeded.nextDueAt, revision: seeded.revision,
        claimType: null, claimToken: null, claimPreviousStatus: null,
      },
    });
    await db.telegramManagedPost.update({
      where: { id: waitingPost.id },
      data: { scheduledAt: waitingPost.scheduledAt, scheduleTargetAt: waitingPost.scheduleTargetAt, status: waitingPost.status },
    });
    requests.length = 0;

    // 2. Add partner post: the one save route takes it (the server schedules it,
    // which an offline workspace cannot do); nothing may be left half-made.
    await open();
    await page.getByRole('button', { name: 'Add partner post' }).click();
    await timeField(2).fill('23:55');
    await page.getByRole('button', { name: 'Write manually' }).last().click();
    await page.getByText('Post title').last().locator('xpath=..').locator('input').first().fill(ctx.marker + ' third');
    await page.getByPlaceholder('Write or edit the Telegram post…').last().fill(ctx.marker + ' third');
    await page.getByRole('button', { name: 'Update', exact: true }).click();
    await eventually(async () => requests, (list) => list.some((line) => line.startsWith('PATCH ')), 'the save request');
    await page.waitForTimeout(1500);
    noRawKeys(await page.locator('body').innerText());
    assert.ok(requests.every((line) => !line.includes('added-placements')), 'the form no longer picks a route by itself: ' + requests.join(', '));
    const after = await stored();
    assert.equal(after.status, 'ACTIVE', 'a failed addition gives the plan back');
    assert.equal(await db.telegramManagedPost.count({ where: { workspaceId: ctx.workspaceId } }), 2, 'a failed addition leaves no new post behind');
  },
};
