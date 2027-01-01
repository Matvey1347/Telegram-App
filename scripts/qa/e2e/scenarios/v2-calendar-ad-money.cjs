const { ORIGIN, TIMEZONE, assert, addDays, dayKey, eventually } = require('../lib/harness.cjs');

/** The moment a Warsaw wall clock shows `time` on `day`. */
function at(day, time) {
  const guess = new Date(day + 'T' + time + ':00Z');
  const shown = new Intl.DateTimeFormat('sv-SE', { timeZone: TIMEZONE, dateStyle: 'short', timeStyle: 'medium' }).format(guess);
  return new Date(guess.getTime() * 2 - Date.parse(shown.replace(' ', 'T') + 'Z'));
}
const label = (day) => new Date(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });

module.exports = {
  slug: 'v2-calendar-money',
  name: 'Calendar v2: unpaid ads keep their money, parts and networks are marked, a free slot differs from a past one, an ad moves by mouse',
  fixtures: { channels: ['Alpha', 'Beta', 'Gamma'], adProducts: false },
  async run({ page, db, workspaceId, channels, marker }) {
    const [alpha, beta, gamma] = channels;
    const today = dayKey(new Date());
    const [first, second, third, fourth] = [1, 2, 3, 4].map((delta) => addDays(today, delta));

    // Alpha and Beta have a publication schedule; Gamma has none, so the plan calendar never returns its ads.
    const schedule = await db.telegramPublicationSchedule.create({ data: {
      workspaceId, isDefault: true, name: marker + ' plan',
      slots: { create: ['00:00', '12:00', '14:10'].map((time, position) => ({ title: 'Ad ' + time, kind: 'AD', time, position })) },
    } });
    await db.telegramChannelPublicationScheduleAssignment.createMany({ data: [alpha, beta].map(({ id }) => ({ workspaceId, channelId: id, scheduleId: schedule.id })) });
    const network = await db.telegramChannelNetwork.create({ data: {
      workspaceId, name: marker + ' network', channels: { create: [alpha, beta].map(({ id }) => ({ workspaceId, telegramChannelId: id })) },
    } });

    // Unpaid deals: no payment rows at all.
    const sell = (advertiserName, places, more = {}) => db.telegramAdSale.create({
      data: {
        workspaceId, advertiserName, settlementCurrency: 'USD', ...more,
        placements: { create: places.map(([channel, day, time, price]) => ({
          workspaceId, telegramChannelId: channel.id, scheduledAt: at(day, time), timezone: TIMEZONE, status: 'RESERVED',
          pricingMode: 'MANUAL', expectedViews: 0, recommendedPrice: price, minimumPrice: 0, agreedPrice: price, currency: 'USD',
        })) },
      },
      include: { placements: true },
    });
    await sell('Whole', [[alpha, first, '12:00', 60], [beta, first, '12:00', 41]]);
    await sell('Parted', [[alpha, second, '12:00', 31], [beta, second, '12:00', 32], [alpha, third, '12:00', 47]]);
    await sell('Lump', [[alpha, fourth, '12:00', 0]], { externalAgreedAmount: 123 });
    await sell('Split', [[beta, third, '12:00', 0], [beta, fourth, '12:00', 0]], { externalAgreedAmount: 250 });
    await sell('Outside', [[gamma, first, '15:00', 55]]);
    const moved = await sell('Moved', [[alpha, first, '14:10', 25]]);

    const day = (key) => page.locator('section[aria-label="' + label(key) + '"]');
    const tile = (key, title) => day(key).locator('button[title="' + title + '"]');
    const text = async (key, title) => (await tile(key, title).innerText()).replace(/\s+/g, ' ');
    const open = async (choice) => {
      await page.context().addCookies([{ name: 'nexeloq-design-choice', value: choice, url: ORIGIN }]);
      await page.goto(ORIGIN + '/new/publication-calendar');
      await tile(first, 'Whole').waitFor({ timeout: 60000 });
    };
    const chooseAllPlans = async () => {
      await page.getByRole('button', { name: 'Publication plan' }).click();
      await page.getByRole('option', { name: 'All plans', exact: true }).click();
      await tile(first, 'Outside').waitFor();
    };

    const backgrounds = new Set();
    for (const choice of ['v2.light', 'v2.dark']) {
      for (const width of [390, 1440]) {
        const where = choice + ' at ' + width + 'px';
        await page.setViewportSize({ width, height: 900 });
        await open(choice);
        backgrounds.add(await page.evaluate(() => getComputedStyle(document.body).backgroundColor));
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no horizontal page scroll, ' + where);

        const whole = await text(first, 'Whole');
        assert.match(whole, /2 ch\./, where);
        assert.match(whole, /101/, 'the whole deal, ' + where);
        assert.doesNotMatch(whole, /\(part\)/, where);
        assert.ok(whole.includes(network.name), 'the exact network replaces its channels, ' + where);

        const part = await text(second, 'Parted');
        assert.match(part, /63.*\(part\)/, 'two of three placements, ' + where);
        assert.match(await text(third, 'Parted'), /47/, where);

        assert.match(await text(fourth, 'Lump'), /123/, 'a deal agreed as one sum, ' + where);
        for (const key of [third, fourth]) {
          const split = await text(key, 'Split');
          assert.match(split, /125/, 'half of the deal on each date, ' + where);
          assert.doesNotMatch(split, /250/, 'the deal is not repeated, ' + where);
        }

        const past = day(today).getByRole('button', { name: /^00:00 · Ad slot · Time passed/ });
        assert.ok(await past.isDisabled(), 'a past slot cannot be taken, ' + where);
        const free = day(second).getByRole('button', { name: /^14:10 · Ad slot · Available 2/ });
        assert.ok(await free.isEnabled(), 'a free slot can be taken, ' + where);

        await chooseAllPlans();
        // Its price comes with the availability, which is read after the calendar itself.
        await eventually(() => text(first, 'Outside'), (value) => /55/.test(value), 'the price of an ad without a schedule, ' + where);
      }
    }
    assert.equal(backgrounds.size, 2, 'light and dark themes differ');

    await page.getByRole('button', { name: 'Schedules', exact: true }).click();
    await page.getByRole('heading', { name: 'Publication schedules' }).waitFor();
    assert.doesNotMatch(await page.getByRole('dialog').last().innerText(), /[А-Яа-яЁё]/, 'the schedules window is in English');

    // By mouse to the next day, then confirm in the window.
    await open('v2.light');
    await tile(first, 'Moved').dragTo(day(second));
    const dialog = page.getByRole('dialog').filter({ hasText: 'Reschedule' });
    await dialog.getByRole('button', { name: 'Move to ' + label(second) + ', 14:10' }).click();
    await eventually(
      () => db.telegramAdSalePlacement.findUniqueOrThrow({ where: { id: moved.placements[0].id } }),
      (placement) => placement.scheduledAt.getTime() === at(second, '14:10').getTime(), 'the moved placement',
    );
    await tile(second, 'Moved').waitFor();
    assert.match(await text(second, 'Moved'), /25/, 'the price stays after the move');
    assert.equal(await tile(first, 'Moved').count(), 0);
  },
};
