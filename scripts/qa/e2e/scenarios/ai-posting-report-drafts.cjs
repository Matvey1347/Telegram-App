const { ORIGIN, assert } = require('../lib/harness.cjs');

module.exports = {
  slug: 'ai-posting-report-drafts',
  name: 'AI Posting report opens only the linked run’s generated posts on desktop and mobile',
  fixtures: { adProducts: false },
  async run({ page, db, workspaceId, channels }) {
    const [channel, otherChannel] = channels;
    const owner = await db.workspaceMember.findFirstOrThrow({ where: { workspaceId } });
    const createPost = (title, status = 'DRAFT') => db.telegramManagedPost.create({
      data: { workspaceId, telegramChannelId: channel.id, assignedMemberId: owner.id, title, status },
    });
    const [draft, olderDraft, scheduled] = await Promise.all([
      createPost('Draft from this report'),
      createPost('Draft from a different report'),
      createPost('Already scheduled', 'SCHEDULED'),
    ]);
    const createRun = (reportPostIds) => db.telegramAiPostingAutopilotRun.create({
      data: {
        workspaceId, telegramChannelId: channel.id, settingsVersion: 1,
        trigger: 'SCHEDULED', status: 'COMPLETED', completedAt: new Date(),
        summary: { reportPostIds },
      },
    });
    const [report, earlierReport] = await Promise.all([createRun([draft.id, scheduled.id]), createRun([olderDraft.id])]);
    const url = (runId, channelId = channel.id) =>
      ORIGIN + '/telegram-posts/' + channelId + '/ai-posting?autopilotRunId=' + runId;
    // The report shows one post at a time; its editor link ends with the post title.
    const editorLink = (title) => page.getByRole('link', { name: new RegExp(title + '$') });
    const next = page.getByRole('button', { name: 'Next post', exact: true });

    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(url(report.id));
      await page.getByText('Post 1 of 2', { exact: true }).waitFor();
      const seen = [];
      for (const position of [1, 2]) {
        await page.getByText('Post ' + position + ' of 2', { exact: true }).waitFor();
        assert.equal(await editorLink(olderDraft.title).count(), 0);
        const post = (await editorLink(draft.title).count()) ? draft : scheduled;
        assert.equal(
          await editorLink(post.title).getAttribute('href'),
          '/telegram-posts/' + channel.id + '/editor?postId=' + post.id,
        );
        seen.push(post.id);
        if (position === 1) await next.click();
      }
      assert.deepEqual(seen.sort(), [draft.id, scheduled.id].sort());
    }
    await page.goto(url(earlierReport.id));
    await editorLink(olderDraft.title).waitFor();
    assert.equal(await editorLink(draft.title).count(), 0);

    const unavailable = page.getByText('Posts from this run are unavailable.', { exact: true });
    await page.goto(url(report.id, otherChannel.id));
    await unavailable.waitFor();

    await db.telegramManagedPost.deleteMany({ where: { workspaceId, id: { in: [draft.id, scheduled.id] } } });
    await page.goto(url(report.id));
    await unavailable.waitFor();
  },
};
