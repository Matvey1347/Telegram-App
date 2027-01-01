const { deflateSync } = require('node:zlib');
const { ORIGIN, assert, eventually } = require('../lib/harness.cjs');

const SIZES = [{ width: 390, height: 844, columns: 1 }, { width: 1440, height: 980, columns: 3 }];
const FIELD = 46;

/** A plain green picture: an image of one pixel counts as a missing photo. */
function photo(size = 40) {
  const crc = (bytes) => {
    let value = ~0;
    for (const byte of bytes) { value ^= byte; for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0); }
    return ~value >>> 0;
  };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head.set([8, 2], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3, Buffer.from([20, 160, 90]))]);
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(Array(size).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
  return 'data:image/png;base64,' + png.toString('base64');
}

/** Alpha is half paid back, Beta has paid back, Gamma only spent; nothing is known of the others. */
async function seed({ db, workspaceId, account, channels: [alpha, beta, gamma, delta, epsilon] }) {
  const category = async (type, key, name) => (await db.transactionCategory.findFirst({ where: { workspaceId, type, key } }))
    ?? db.transactionCategory.create({ data: { workspaceId, type, key, name, isSystem: true } });
  const ads = await category('expense', 'advertising', 'Advertising');
  const bought = await category('expense', 'buy_channels', 'Buy channels');
  const sold = await category('income', 'channel_advertising_revenue', 'Channel advertising revenue');
  const pay = (channel, { type, id, name }, amount) => ({
    workspaceId, accountId: account.id, telegramChannelId: channel.id, type, categoryId: id, category: name,
    amount, currency: 'USD', amountInPrimaryCurrency: amount, exchangeRateToPrimary: 1, date: new Date(Date.now() - 864e5),
  });
  await db.transaction.createMany({ data: [
    pay(alpha, ads, 200), pay(alpha, bought, 100), pay(alpha, sold, 150),
    pay(beta, ads, 100), pay(beta, sold, 250), pay(gamma, ads, 80),
  ] });
  const subscribers = [[alpha, 300], [beta, 900], [gamma, 500], [delta, 100]];
  for (const [channel, currentSubscribersCount] of subscribers) await db.telegramChannel.update({ where: { id: channel.id }, data: { currentSubscribersCount } });
  // One ad brings 10 USD, so 150 USD are 15 ads.
  await db.telegramChannel.update({ where: { id: alpha.id }, data: { ownViewsPerPost: 1000, adBaseCpm: 10, photoUrl: photo() } });
  const network = await db.telegramChannelNetwork.create({ data: { workspaceId, name: 'E2E network', channels: { create: [alpha, beta].map(({ id }) => ({ workspaceId, telegramChannelId: id })) } } });
  return { network, epsilon };
}

module.exports = {
  slug: 'v2-money', name: 'New design: money, order, pictures and names of channel cards at 390 and 1440 px, and one height of fields in «Different per channel»',
  fixtures: { channels: ['🔥 Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon'], adProducts: false },
  async run(ctx) {
    const { page, marker, channels } = ctx;
    await seed(ctx);
    const shown = (title) => title.replace('🔥 ', '');
    const [alpha, beta, gamma, delta, epsilon] = channels.map(({ title }) => shown(title));
    const design = (theme) => page.context().addCookies([{ name: 'nexeloq-design-choice', value: 'v2.' + theme, url: ORIGIN }]);
    const cards = page.locator('article').filter({ hasText: marker });
    const names = () => cards.evaluateAll((items) => items.map((item) => item.querySelector('button').textContent));
    const ordered = (expected, label) => eventually(names, (now) => JSON.stringify(now) === JSON.stringify(expected), label);
    const boxes = (locator) => locator.evaluateAll((items) => items.map((item) => { const { x, y, width, height } = item.getBoundingClientRect(); return { x, y, width, height }; }));
    // Painted, not read: the style may hold `oklch(…)`, whose numbers are not red, green and blue.
    const color = (locator) => locator.evaluate((item) => {
      const paint = document.createElement('canvas').getContext('2d');
      paint.fillStyle = getComputedStyle(item).color;
      paint.fillRect(0, 0, 1, 1);
      return [...paint.getImageData(0, 0, 1, 1).data].slice(0, 3);
    });

    for (const theme of ['light', 'dark']) {
      await design(theme);
      for (const { columns, ...size } of SIZES) {
        const at = (message) => `${size.width}px ${theme}: ${message}`;
        await page.setViewportSize(size);
        await page.goto(ORIGIN + '/telegram-channels?tab=channels');
        await cards.first().waitFor({ timeout: 60000 });
        await ordered([beta, gamma, alpha, delta, epsilon], at('channels by subscribers'));
        assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme);

        // Names have no emoji.
        assert.ok(!(await cards.allInnerTexts()).join().includes('🔥'), at('a name shows its emoji'));

        // The money of a channel that is half paid back.
        const card = cards.filter({ hasText: alpha });
        const spent = card.getByRole('button', { name: /^Spent/ }), earned = card.getByTitle('Earned');
        assert.match(await spent.innerText(), /300/);
        assert.match(await earned.innerText(), /150/);
        const [red, green] = [await color(spent.locator('b')), await color(earned.locator('b'))];
        assert.ok(red[0] - red[1] > 40 && green[1] - green[0] > 40, at(`spent is ${red}, earned is ${green}`));
        const [[left], [right]] = [await boxes(spent), await boxes(earned)];
        assert.ok(Math.abs(left.y + left.height / 2 - right.y - right.height / 2) <= 2 && left.x + left.width <= right.x, at('spent and earned are not on one line'));
        const [[meter], [own]] = [await boxes(card.getByRole('meter')), await boxes(card)];
        assert.ok(own.width - meter.width <= 30, at(`the payback is ${meter.width}px of ${own.width}px`));
        assert.equal(await card.getByRole('meter').getAttribute('aria-valuetext'), '50%');
        assert.match(await card.innerText(), /To break even\s*15 ads/);
        if (size.width > 390) {
          await spent.hover();
          assert.match(await eventually(() => card.innerText(), (text) => text.includes('Buying the channel'), at('what the money went on')), /Spent[\s\S]*300[\s\S]*Advertising[\s\S]*200[\s\S]*Buying the channel[\s\S]*100/);
          await page.mouse.move(0, 0);
        }

        // Cards of different height close up in their own columns.
        const places = await boxes(cards);
        for (const [index, place] of places.entries()) {
          if (index % columns) assert.ok(place.x > places[index - 1].x && (index >= columns || Math.abs(place.y - places[0].y) <= 1), at('a row does not read left to right'));
          const above = places[index - columns];
          if (above) assert.ok(Math.abs(place.x - above.x) <= 1 && Math.abs(place.y - above.y - above.height - 12) <= 2, at(`card ${index + 1} is ${place.y - above.y - above.height}px under the one above`));
        }
        assert.ok(columns === 1 || new Set(places.map(({ height }) => Math.round(height))).size > 1, at('all the cards are of one height, nothing was checked'));
        // The Tab key goes from card to card in the order of the list.
        await cards.first().getByRole('button').first().focus();
        const visited = [];
        for (let press = 0; press < 40 && visited.length < channels.length; press++) {
          const name = await page.evaluate(() => document.activeElement?.closest('article')?.querySelector('button').textContent);
          if (name && !visited.includes(name)) visited.push(name);
          await page.keyboard.press('Tab');
        }
        assert.deepEqual(visited, await names(), at('the Tab key leaves the order of the cards'));

        // A photo is a bare circle; letters stay only where there is no photo.
        const picture = card.locator('[data-entity-avatar]');
        assert.equal(await picture.getAttribute('data-entity-avatar'), 'photo');
        assert.equal(await cards.filter({ hasText: beta }).locator('[data-entity-avatar]').getAttribute('data-entity-avatar'), 'fallback');
        const look = await picture.evaluate((item) => { const { borderRadius, borderTopWidth, backgroundColor } = getComputedStyle(item); return { borderRadius, borderTopWidth, backgroundColor, letters: getComputedStyle(item.firstElementChild).display }; });
        assert.deepEqual(look, { borderRadius: '50%', borderTopWidth: '0px', backgroundColor: 'rgba(0, 0, 0, 0)', letters: 'none' }, at('there is something under the photo'));

        // The add button is small, and the tabs stand in one line with it.
        const [[add]] = [await boxes(page.getByRole('button', { name: 'Add channel' }))];
        assert.ok(add.height <= 46 && add.width <= (size.width === 390 ? 46 : 220), at(`the add button is ${add.width}x${add.height}px`));
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= size.width, at('the page scrolls sideways'));

        await page.goto(ORIGIN + '/telegram-channels?tab=networks');
        const network = page.locator('article, [data-masonry-content]').filter({ hasText: 'E2E network' }).first();
        await network.waitFor({ timeout: 60000 });
        assert.match(await network.getByRole('button', { name: /^Spent/ }).innerText(), /400/);
        assert.match(await network.getByTitle('Earned').innerText(), /400/);
        assert.equal(await network.getByRole('meter', { name: 'Payback' }).getAttribute('aria-valuetext'), '100%');
      }
    }

    // Every field sorts both ways; a channel without a figure is the last one in both.
    await page.goto(ORIGIN + '/telegram-channels?tab=channels');
    await ordered([beta, gamma, alpha, delta, epsilon], 'the usual order');
    const turn = () => page.getByRole('button', { name: /^Order: / }).click();
    await turn();
    await ordered([delta, alpha, gamma, beta, epsilon], 'subscribers ascending, the unknown last');
    await page.getByRole('button', { name: 'Sorting', exact: true }).click();
    await page.getByRole('option', { name: 'Payback', exact: true }).click();
    await ordered([beta, alpha, gamma, delta, epsilon], 'payback descending, the unknown last');
    await turn();
    await ordered([gamma, alpha, beta, delta, epsilon], 'payback ascending, the unknown last');

    // «Different per channel»: the date and the time are as high as every other field.
    const tap = async (target) => { await page.waitForTimeout(400); await target.click(); };
    await page.goto(ORIGIN + '/ad-campaigns?section=mutual-promotion&create-new=own-channels');
    await page.getByRole('heading', { name: 'What do we advertise?' }).waitFor({ timeout: 60000 });
    const pick = (name) => tap(page.getByRole('checkbox', { name }));
    await pick(alpha);
    await tap(page.getByRole('button', { name: 'Next: 1 channel', exact: true }));
    await pick(beta);
    await pick(gamma);
    await tap(page.getByRole('button', { name: 'Next: 2 channels', exact: true }));
    await page.getByRole('heading', { name: 'When does it go out?' }).waitFor();
    await tap(page.getByText('Different per channel', { exact: true }));
    for (const { columns, ...size } of SIZES) {
      await page.setViewportSize(size);
      const fields = page.locator('details[open] .nx-frame-label + *');
      await fields.first().waitFor();
      const heights = (await boxes(fields)).map(({ height }) => Math.round(height));
      assert.ok(heights.length >= 4 && heights.every((height) => height === FIELD), `${size.width}px: the fields are ${heights} px high`);
    }
  },
};
