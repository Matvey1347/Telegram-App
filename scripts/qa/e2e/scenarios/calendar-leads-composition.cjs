const { ORIGIN, assert } = require('../lib/harness.cjs');

module.exports = {
  slug: 'calendar-leads-composition',
  name: 'Leads deal shows full network coverage across schedule and date filters on desktop and phone',
  fixtures: { channels: ['Alpha', 'Beta', 'Gamma'], adProducts: false, locale: 'ru' },
  async run({ page, db, workspaceId, marker, channels }) {
    const network = await db.telegramChannelNetwork.create({ data: { workspaceId, name: marker + ' network' } });
    for (const channel of channels) await db.telegramChannelNetworkMember.create({ data: {
      workspaceId, networkId: network.id, telegramChannelId: channel.id,
    } });
    const schedule = await db.telegramPublicationSchedule.create({ data: {
      workspaceId, name: marker + ' schedule', isDefault: true,
    } });
    await db.telegramChannelPublicationScheduleAssignment.create({ data: {
      workspaceId, scheduleId: schedule.id, channelId: channels[0].id,
    } });
    const sale = await db.telegramAdSale.create({ data: {
      workspaceId, advertiserName: marker, settlementCurrency: 'UAH', dealKind: 'LEADS', status: 'CONFIRMED',
    } });
    for (const [index, channel] of channels.slice(0, 2).entries()) await db.telegramAdSalePlacement.create({ data: {
      workspaceId, telegramAdSaleId: sale.id, telegramChannelId: channel.id, status: 'SCHEDULED',
      scheduledAt: new Date(Date.now() + (index * 24 + 1) * 3600000), timezone: 'UTC', pricingMode: 'MANUAL',
      expectedViews: 0, recommendedPrice: 0, minimumPrice: 0, agreedPrice: 0, currency: 'UAH',
    } });
    const single = await db.telegramAdSale.create({ data: {
      workspaceId, advertiserName: marker + ' single', settlementCurrency: 'UAH', dealKind: 'LEADS', status: 'CONFIRMED',
    } });
    await db.telegramAdSalePlacement.create({ data: {
      workspaceId, telegramAdSaleId: single.id, telegramChannelId: channels[0].id, telegramChannelNetworkId: network.id,
      status: 'SCHEDULED', scheduledAt: new Date(Date.now() + 2 * 3600000), timezone: 'UTC', pricingMode: 'MANUAL',
      expectedViews: 0, recommendedPrice: 0, minimumPrice: 0, agreedPrice: 0, currency: 'UAH',
    } });
    await page.context().addCookies([{ name: 'nexeloq-design-choice', value: 'v2.light', url: ORIGIN }]);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(ORIGIN + '/new/publication-calendar');
      const cards = page.getByRole('button').filter({ hasText: marker }).filter({ hasText: 'Залив' });
      await cards.first().waitFor({ timeout: 60000 });
      const text = await cards.allTextContents();
      assert.ok(text.some(value => /2 из 3/.test(value)), 'whole deal coverage across filters');
      assert.ok(text.some(value => /1 из 3/.test(value)), 'explicit network for one placement');
      assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= width, `calendar fits ${width}px`);
    }
  },
};
