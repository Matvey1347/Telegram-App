const { ORIGIN, assert } = require('../lib/harness.cjs');

const IMAGE = 'data:image/gif;base64,R0lGODlhAQABAIAAAP8AAAAAACwAAAAAAQABAAACAkQBADs=';

module.exports = {
  slug: 'ai-posting-report-drafts',
  name: 'AI Posting report pages through the linked run’s 13 saved posts on desktop and mobile',
  fixtures: { adProducts: false },
  async run({ page, db, workspaceId, channels, readApi }) {
    const [channel, otherChannel] = channels;
    const owner = await db.workspaceMember.findFirstOrThrow({ where: { workspaceId } });
    const createPost = (title, data) => db.telegramManagedPost.create({
      data: { workspaceId, telegramChannelId: channel.id, assignedMemberId: owner.id, title, text: title, ...data },
    });
    // One draft and twelve scheduled posts; distinct creation times make the API order observable.
    const posts = await Promise.all(Array.from({ length: 13 }, (_, index) => {
      const title = 'Report post ' + String(index + 1).padStart(2, '0');
      return createPost(title, {
        status: index ? 'SCHEDULED' : 'DRAFT',
        scheduledAt: index ? new Date(Date.now() + index * 86400000) : null,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, index)),
        text: '**Bold ' + title + '** [Source ' + (index + 1) + '](https://example.test/' + (index + 1) + ')',
        imageUrls: [IMAGE],
      });
    }));
    const otherRunPost = await createPost('Draft from a different report', { status: 'DRAFT' });
    const createRun = (reportPostIds) => db.telegramAiPostingAutopilotRun.create({
      data: {
        workspaceId, telegramChannelId: channel.id, settingsVersion: 1,
        trigger: 'SCHEDULED', status: 'COMPLETED', completedAt: new Date(),
        summary: { reportPostIds },
      },
    });
    const [report, earlierReport] = await Promise.all([createRun(posts.map((post) => post.id)), createRun([otherRunPost.id])]);
    const url = (runId, channelId = channel.id) =>
      ORIGIN + '/telegram-posts/' + channelId + '/ai-posting?autopilotRunId=' + runId;
    // The editor link ends with the post title.
    const editorLink = (title) => page.getByRole('link', { name: new RegExp(title + '$') });
    const button = (name) => page.getByRole('button', { name, exact: true });
    const workflowButtons = page.getByRole('button', { name: /generat|import|replan|schedul/i });

    await page.goto(url(report.id));
    const response = await readApi('/telegram-channels/' + channel.id + '/managed-posts?autopilotRunId=' + report.id + '&all=true');
    const ordered = response.items.map((item) => posts.find((post) => post.id === item.id));
    assert.deepEqual(ordered.map((post) => post.title), posts.map((post) => post.title).reverse());

    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(url(report.id));
      for (const [index, post] of ordered.entries()) {
        if (index) await button('Next post').click();
        await page.getByText('Post ' + (index + 1) + ' of 13', { exact: true }).waitFor();
        const number = posts.indexOf(post) + 1;
        assert.equal(
          await editorLink(post.title).getAttribute('href'),
          '/telegram-posts/' + channel.id + '/editor?postId=' + post.id,
        );
        const bold = page.getByText('Bold ' + post.title, { exact: true });
        await bold.waitFor();
        assert.ok(await bold.evaluate((node) => Number(getComputedStyle(node).fontWeight) >= 600), 'bold formatting is rendered');
        assert.equal(await page.getByText('**', { exact: false }).count(), 0);
        assert.equal(
          await page.getByRole('link', { name: 'Source ' + number, exact: true }).getAttribute('href'),
          'https://example.test/' + number,
        );
        assert.ok(await page.locator('img[src^="data:image/gif"]').first().isVisible(), 'post media is shown');
      }
      assert.ok(await button('Next post').isDisabled());
      assert.equal(await workflowButtons.count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no horizontal scroll');
    }
    await page.goto(url(earlierReport.id));
    await editorLink(otherRunPost.title).waitFor();
    await page.getByText('Post 1 of 1', { exact: true }).waitFor();

    const unavailable = page.getByText('Posts from this run are unavailable.', { exact: true });
    await page.goto(url(report.id, otherChannel.id));
    await unavailable.waitFor();
    assert.ok(page.url().includes('/telegram-posts/' + otherChannel.id + '/'), 'the channel is not replaced');
    await page.goto(url(report.id, 'missing-channel'));
    await unavailable.waitFor();
    assert.ok(page.url().includes('/telegram-posts/missing-channel/'), 'the channel is not replaced');

    await db.telegramManagedPost.deleteMany({ where: { workspaceId, id: { in: posts.map((post) => post.id) } } });
    await page.goto(url(report.id));
    await unavailable.waitFor();
  },
};
