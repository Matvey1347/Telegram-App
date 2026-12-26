const { mkdirSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { ORIGIN, assert, eventually } = require('../lib/harness.cjs');
const { seedPosts } = require('./vp-v2-wizard.cjs');

// E2E_DEBUG=1 keeps screenshots of each step at both widths for a visual check.
const shots = process.env.E2E_DEBUG ? join(tmpdir(), 'nexeloq-e2e-vp-publications') : null;
if (shots) mkdirSync(shots, { recursive: true });

module.exports = {
  slug: 'vp-v2-days', fixtures: { adProducts: false },
  name: 'New design: one VP goes out twice, every publication with its own day, time, format and post',
  async run(ctx) {
    const { page, db, workspaceId, channels: [alpha, beta] } = ctx;
    await seedPosts(ctx);
    const formats = {};
    for (const [name, deleteAfterHours] of [['1/24', 24], ['1/48', 48]]) {
      formats[name] = (await db.telegramAdProduct.create({ data: { workspaceId, telegramChannelId: alpha.id, name, deleteAfterHours, defaultPricingMode: 'FIXED', defaultFixedPrice: 100, minimumPrice: 100, currency: 'USD' } })).id;
    }
    await page.context().addCookies([{ name: 'nexeloq-appearance', value: 'v2.light', url: ORIGIN }]);
    const shot = async (name) => {
      if (!shots) return;
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 980 });
        await page.waitForTimeout(300);
        await page.screenshot({ path: join(shots, name + '-' + width + '.png') });
      }
      await page.setViewportSize({ width: 1440, height: 980 });
    };
    const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
    const tap = async (target) => { await page.waitForTimeout(400); await target.click(); };
    const question = (name) => page.getByRole('heading', { name }).waitFor();
    const row = (number) => page.getByRole('region', { name: 'Publication ' + number, exact: true });

    await page.goto(ORIGIN + '/ad-campaigns?section=mutual-promotion&create-new=mutual-promotion');
    await question('Who is the partner?');
    await page.getByLabel('Partner', { exact: true }).fill('@partner_' + ctx.marker.split('-').pop());
    await tap(button('Next'));
    await question('What does the partner advertise?');
    await tap(page.getByRole('button', { name: /Add a promo/ }));
    await tap(button(beta.title));
    await tap(page.getByRole('radio', { name: beta.title + ' post' }));
    await page.getByRole('button', { name: new RegExp(beta.title + ' link') }).waitFor();
    await tap(button('Next'));

    await question('What goes out on my side and when?');
    await tap(page.getByRole('button', { name: /Choose my channels/ }));
    await tap(page.getByRole('checkbox', { name: alpha.title }));
    await tap(button('Done'));
    await tap(button('1/24'));
    const day = button('Today').locator('xpath=..').getByRole('button').nth(3);
    // The second day is picked on the board of "Today", opened over the window.
    await tap(button('Open the calendar'));
    const calendar = page.getByRole('dialog', { name: 'Calendar' });
    await tap(calendar.getByRole('region', { name: 'Day board' }).locator('button[aria-pressed]').nth(3));
    await shot('calendar');
    await tap(calendar.getByRole('button', { name: /^Pick the day/ }));
    await calendar.getByRole('button', { name: /^Take the day off/ }).waitFor();
    await tap(button('Back', calendar));
    await row(2).waitFor();
    assert.equal(await day.getAttribute('aria-pressed'), 'true');
    for (const number of [1, 2]) {
      await tap(row(number).getByRole('button', { name: /^Add the post for this placement/ }));
      await tap(row(number).getByRole('radio', { name: /Write here/ }));
      await row(number).getByPlaceholder('Write or edit the Telegram post…').fill('Partner text ' + number);
    }
    await shot('post');
    await tap(row(2).getByRole('button', { name: /^Publication 2/ }));
    await tap(button('1/48', row(2)));
    await page.getByLabel('Time: Publication 2', { exact: true }).fill('09:15');
    await shot('when');

    // A double tap on the day only asks; the entered post stays until "Take off" is pressed.
    await day.dblclick();
    await page.getByRole('alert').getByText('Take the day off').waitFor();
    assert.equal(await day.getAttribute('aria-pressed'), 'true');
    await shot('question');
    await tap(button('Keep'));
    assert.equal(await page.getByRole('region', { name: /^Publication \d$/ }).count(), 2);

    await tap(button('Next'));
    await page.getByRole('heading', { name: 'Review' }).waitFor();
    await page.getByRole('region', { name: 'Views forecast' }).getByText('no data yet').first().waitFor();
    await shot('review');
    await tap(button('Preview: Publication 2'));
    await page.getByRole('dialog').last().getByText('Partner text 2').first().waitFor();
    await shot('preview');
    await tap(button('Back', page.getByRole('dialog').last()));
    const request = page.waitForRequest((item) => item.method() === 'POST' && /cross-promotion-plans/.test(item.url()));
    await tap(button('Schedule'));
    const [first, second] = (await request).postDataJSON().publicationPost.publisherPublications;
    assert.deepEqual([first, second].map(({ post, placements }) => [post.text, placements[0].telegramAdProductId]),
      [['Partner text 1', formats['1/24']], ['Partner text 2', formats['1/48']]]);
    assert.notEqual(first.placements[0].scheduledAt.slice(0, 10), second.placements[0].scheduledAt.slice(0, 10));
    await eventually(() => db.crossPromotionPlan.count({ where: { workspaceId } }), (count) => count === 1, 'the plan');
  },
};
