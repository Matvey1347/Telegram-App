const { API, ORIGIN, assert } = require("../lib/harness.cjs");

module.exports = {
  slug: "channel-sync-health",
  name: "Stale channel statistics are visible on mobile",
  fixtures: { channels: ["Sources", "Other sources"], adProducts: false },
  async run({ page, db, channels, readApi }) {
    const [channel, otherChannel] = channels;
    const lastSuccessAt = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000);
    await db.telegramChannel.updateMany({
      where: { id: { in: channels.map((row) => row.id) } },
      data: { autoSyncEnabled: true, syncIncludeChannelStats: true },
    });
    await db.telegramChannelSyncSourceState.createMany({
      data: channels.map(({ id }) => ({
        channelId: id,
        source: "syncIncludeChannelStats",
        status: "error",
        lastAttemptAt: new Date(),
        lastSuccessAt,
        lastErrorCode: "CHANNEL_STATS_FAILED",
      })),
    });
    const channelTitle = page.getByText(channel.title, { exact: true });
    const staleBadge = (title) =>
      title.locator("..").getByText("Data stale", { exact: true });
    const targetBadge = staleBadge(channelTitle);
    const otherBadge = staleBadge(
      page.getByText(otherChannel.title, { exact: true }),
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(ORIGIN + "/telegram-channels");
    await channelTitle.waitFor({ timeout: 60000 });
    await targetBadge.waitFor();
    await otherBadge.waitFor();
    const listing = await readApi("/telegram-channels");
    const comparison = await readApi("/dashboard/comparison");
    const listed = listing.items.find((row) => row.id === channel.id);
    const rated = comparison.periods[0].channels.find(
      (row) => row.id === channel.id,
    );
    assert.deepEqual(
      rated.channelStatsHealth,
      listed.sourceHealth.syncIncludeChannelStats,
    );
    const width = await page.evaluate(() => ({
      document: document.documentElement.scrollWidth,
      viewport: innerWidth,
    }));
    assert.ok(
      width.document <= width.viewport,
      "channel list must fit a 390px viewport",
    );
    const updated = await page.evaluate(
      async ({ api, id }) => {
        const response = await fetch(`${api}/telegram-channels/${id}`, {
          method: "PATCH",
          credentials: "include",
          headers: {
            "content-type": "application/json",
            "X-Workspace-Id": localStorage.getItem("selected-workspace-id"),
          },
          body: JSON.stringify({ syncIncludeChannelStats: false }),
        });
        return response.status;
      },
      { api: API, id: channel.id },
    );
    assert.equal(updated, 200);
    // The title can rehydrate from the persisted list before the fresh read.
    const [refreshedList] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().startsWith(`${API}/telegram-channels?`) &&
          response.request().method() === "GET" &&
          new URL(response.url()).searchParams.has("archived"),
      ),
      page.reload(),
    ]);
    assert.equal(refreshedList.status(), 200);
    await targetBadge.waitFor({ state: "detached" });
    await channelTitle.waitFor({ timeout: 60000 });
    assert.equal(await targetBadge.count(), 0);
    await otherBadge.waitFor();
    const disabled = await readApi("/telegram-channels");
    assert.equal(
      disabled.items.find((row) => row.id === channel.id).sourceHealth
        .syncIncludeChannelStats.isStale,
      false,
    );
  },
};
