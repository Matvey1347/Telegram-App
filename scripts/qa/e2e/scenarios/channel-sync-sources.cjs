const { ORIGIN, assert, eventually } = require('../lib/harness.cjs');

module.exports = {
  slug: 'channel-sync-sources',
  name: 'Channel sources: enable statistics without changing another source',
  fixtures: { channels: ['Sources'], adProducts: false },
  async run({ page, db, channels }) {
    const channel = channels[0];
    await db.telegramChannel.update({ where: { id: channel.id }, data: {
      autoSyncEnabled: true, syncIncludeChannelStats: false, syncIncludePostMetrics: false,
    } });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(ORIGIN + '/telegram-channels');
    await page.getByText(channel.title, { exact: true }).first().waitFor({ timeout: 60000 });
    await page.getByRole('button', { name: /Channel setup .* Open settings/ }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('tab', { name: 'Sources' }).click();
    await dialog.getByText(/automatic sync is on, but channel statistics are disabled/i).waitFor();
    await dialog.getByRole('button', { name: 'Enable channel statistics' }).click();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    const saved = await eventually(() => db.telegramChannel.findUnique({ where: { id: channel.id } }),
      (row) => row?.syncIncludeChannelStats === true, 'statistics enabled');
    assert.equal(saved.syncIncludePostMetrics, false, 'another disabled source stays disabled');
  },
};
