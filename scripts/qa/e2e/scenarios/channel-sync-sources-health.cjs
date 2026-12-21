const { ORIGIN, assert, eventually } = require("../lib/harness.cjs");

module.exports = {
  slug: "channel-sync-sources-health",
  name: "Channel Sources shows collection states and saves one flag on mobile",
  fixtures: { channels: ["Sources"], adProducts: false },
  async run({ page, db, channels }) {
    const channel = channels[0];
    const old = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000);
    await db.telegramChannel.update({
      where: { id: channel.id },
      data: {
        autoSyncEnabled: true,
        syncIncludePostMetrics: false,
        syncIncludeAudienceSnapshot: true,
      },
    });
    await db.telegramChannelSyncSourceState.createMany({
      data: [
        {
          channelId: channel.id,
          source: "syncIncludeChannelStats",
          status: "success",
          lastAttemptAt: old,
          lastSuccessAt: old,
        },
        {
          channelId: channel.id,
          source: "syncIncludeAudienceSnapshot",
          status: "error",
          lastAttemptAt: new Date(),
          lastErrorCode: "CHAT_ADMIN_REQUIRED",
        },
      ],
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(ORIGIN + "/telegram-channels");
    await page
      .getByText(channel.title, { exact: true })
      .first()
      .waitFor({ timeout: 60000 });
    await page
      .getByRole("button", { name: /Channel setup .* Open settings/ })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("tab", { name: "Sources" }).click();
    await dialog
      .getByText(/administrator access is required/i)
      .first()
      .waitFor();
    await dialog.getByText(/stale \(5 days\)/i).waitFor();
    await dialog
      .getByText(/status unknown/i)
      .first()
      .waitFor();
    await dialog.getByRole("button", { name: "Enable Post metrics" }).click();
    await dialog.getByText("Unsaved changes").waitFor();
    const size = await page.evaluate(() => ({
      document: document.documentElement.scrollWidth,
      viewport: innerWidth,
    }));
    assert.ok(
      size.document <= size.viewport,
      "settings must fit a 390px viewport",
    );
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    const saved = await eventually(
      () => db.telegramChannel.findUnique({ where: { id: channel.id } }),
      (row) => row?.syncIncludePostMetrics === true,
      "post metrics enabled",
    );
    assert.equal(saved.syncIncludeAudienceSnapshot, true);
    assert.equal(saved.syncIncludeChannelStats, true);
  },
};
