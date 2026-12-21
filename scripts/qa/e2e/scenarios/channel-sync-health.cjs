const { API, ORIGIN, assert } = require("../lib/harness.cjs");

module.exports = {
  slug: "channel-sync-health",
  name: "Stale channel statistics are visible on mobile",
  fixtures: { channels: ["Sources"], adProducts: false },
  async run({ page, db, channels, readApi }) {
    const channel = channels[0];
    const lastSuccessAt = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000);
    await db.telegramChannel.update({
      where: { id: channel.id },
      data: { autoSyncEnabled: true, syncIncludeChannelStats: true },
    });
    await db.telegramChannelSyncSourceState.create({
      data: {
        channelId: channel.id,
        source: "syncIncludeChannelStats",
        status: "error",
        lastAttemptAt: new Date(),
        lastSuccessAt,
        lastErrorCode: "CHANNEL_STATS_FAILED",
      },
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(ORIGIN + "/telegram-channels");
    await page
      .getByText(channel.title, { exact: true })
      .first()
      .waitFor({ timeout: 60000 });
    await page.getByText("Data stale", { exact: true }).waitFor();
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
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${localStorage.getItem("telegram_system_access_token")}`,
            "X-Workspace-Id": localStorage.getItem("selected-workspace-id"),
          },
          body: JSON.stringify({ syncIncludeChannelStats: false }),
        });
        return response.status;
      },
      { api: API, id: channel.id },
    );
    assert.equal(updated, 200);
    await page.reload();
    await page
      .getByText(channel.title, { exact: true })
      .first()
      .waitFor({ timeout: 60000 });
    assert.equal(
      await page.getByText("Data stale", { exact: true }).count(),
      0,
    );
    const disabled = await readApi("/telegram-channels");
    assert.equal(
      disabled.items.find((row) => row.id === channel.id).sourceHealth
        .syncIncludeChannelStats.isStale,
      false,
    );
  },
};
