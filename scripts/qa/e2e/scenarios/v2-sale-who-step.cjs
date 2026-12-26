const { ORIGIN, assert, eventually } = require('../lib/harness.cjs');

const DESKTOP = { width: 1440, height: 980 };
const PHONE = { width: 390, height: 844 };
/** Borders and fractions of a pixel. */
const near = (a, b) => Math.abs(a - b) <= 2;
const right = (box) => box.x + box.width;
/** What the closed «Origin» shows and what its list calls the same choice. */
const ORIGINS = {
  en: [['New', 'New (internal)'], ['External', 'New (external)'], ['Repeat', 'Repeat'], ['adsell.io', 'adsell.io'], ['Collaborator', 'Collaborator.pro'], ['telega.io', 'telega.io']],
  ru: [['Новая', 'Новая (внутренняя)'], ['Внешняя', 'Новая (внешняя)'], ['Повторная', 'Повторная'], ['adsell.io', 'adsell.io'], ['Collaborator', 'Collaborator.pro'], ['telega.io', 'telega.io']],
};

module.exports = {
  slug: 'v2-who', name: 'v2: «Who bought it?» keeps its fields in place at 1440 and 390 px and knows the client',
  fixtures: { adProducts: false },
  async run({ page, db, workspaceId, marker }) {
    const client = (displayName, telegramUsername) => db.telegramAdvertiser.create({ data: {
      workspaceId, displayName, telegramUsername, totalSalesCount: 2, lastPurchaseAt: new Date(Date.now() - 86400000),
    } });
    await client('Recent Buyer', '@recent_buyer');
    await client('Known Buyer', '@known_buyer');
    await page.context().addCookies([{ name: 'nexeloq-appearance', value: 'v2.light', url: ORIGIN }]);
    await page.goto(ORIGIN + '/ad-sales/sales?create-new=sale');
    const window = page.locator('dialog[open]').filter({ hasText: 'Ad sale' });
    const question = window.getByRole('heading', { name: 'Who bought it?', exact: true });
    await question.waitFor({ timeout: 60000 });
    const field = window.getByLabel('Client', { exact: true });
    const control = (name) => window.getByRole('button', { name, exact: true });
    const [sold, origin, seller] = ['What was sold', 'Origin', 'Sold by'].map(control);
    /** Places of the fields once the window has stopped moving. */
    const places = async (...fields) => {
      let last = '';
      return eventually(async () => {
        const boxes = await Promise.all(fields.map((item) => item.boundingBox()));
        const now = JSON.stringify(boxes), still = now === last && boxes.every(Boolean);
        last = now;
        return still ? boxes : null;
      }, Boolean, 'the fields to stand still');
    };
    const shows = (button, text) => eventually(() => button.innerText(), (value) => value.includes(text), 'the field to show ' + text);

    for (const size of [DESKTOP, PHONE]) {
      await page.setViewportSize(size);
      await field.fill('');
      const at = (message) => `${size.width}px: ${message}`;

      // A recent buyer: the same question stays open with the rest of it filled in.
      await window.getByRole('radio', { name: /Recent Buyer/ }).click();
      await shows(origin, 'Repeat');
      await shows(seller, 'E2E ' + marker);
      assert.equal(await field.inputValue(), 'Recent Buyer');
      assert.ok(await question.isVisible(), at('choosing a client stays on the question'));

      const [who, a, b, c] = await places(field, sold, origin, seller);
      assert.ok(a.y >= who.y + who.height, at('the three fields are under the client'));
      assert.ok(near(a.y, b.y) && right(a) <= b.x, at('«What was sold» and «Origin» are side by side'));
      if (size === DESKTOP) {
        assert.ok(near(b.y, c.y) && right(b) <= c.x, at('«Sold by» is on the same line'));
        assert.ok(near(a.width, b.width) && near(b.width, c.width), at('the three fields are equally wide'));
      } else {
        assert.ok(c.y >= a.y + a.height, at('«Sold by» is on the second line'));
        assert.ok(near(c.x, a.x) && near(right(c), right(b)), at('«Sold by» takes the whole line'));
      }

      // A username of a client in the base, typed without "@".
      await field.fill('known_buyer');
      await eventually(() => field.inputValue(), (value) => value === 'Known Buyer', 'the typed username to become the client');
      await shows(origin, 'Repeat');

      // A new name.
      await field.fill('Brand New Buyer');
      await window.getByText('A new client named “Brand New Buyer” is added when the sale is saved').waitFor();
      await shows(origin, 'New');
      assert.ok(await question.isVisible(), at('a new name stays on the question'));
    }

    // Every origin is readable in the closed field; the list keeps the full names.
    for (const [locale, names] of Object.entries(ORIGINS)) {
      if (locale === 'ru') {
        await db.user.update({ where: { email: marker + '@example.test' }, data: { locale: 'ru' } });
        await page.context().addCookies([{ name: 'telegram-system-locale', value: 'ru', url: ORIGIN }]);
        await page.goto(ORIGIN + '/ad-sales/sales?create-new=sale');
        // The window left by the reload is kept as a draft.
        await page.locator('dialog[open]').getByRole('button', { name: 'Начать заново' }).click({ timeout: 60000 });
      }
      const button = page.locator('dialog[open]').getByRole('button', { name: locale === 'ru' ? 'Откуда' : 'Origin', exact: true });
      await button.waitFor({ timeout: 60000 });
      for (const size of [DESKTOP, PHONE]) {
        await page.setViewportSize(size);
        await places(button);
        for (const [short, full] of names) {
          await button.click();
          const option = page.getByRole('option').filter({ has: page.getByText(full, { exact: true }) });
          await option.waitFor();
          assert.equal(await page.getByRole('option').count(), names.length, 'the list has every origin');
          await option.click();
          const label = button.locator('.truncate');
          await eventually(() => label.innerText(), (value) => value === short, `the closed field to show ${short}`);
          const { text, room } = await label.evaluate((node) => ({ text: node.scrollWidth, room: node.clientWidth }));
          assert.ok(text <= room, `${size.width}px, ${locale}: «${short}» is cut, ${text} px in ${room}`);
        }
      }
    }
    assert.equal(await db.telegramAdSale.count({ where: { workspaceId } }), 0, 'nothing is recorded');
    assert.equal(await db.telegramAdvertiser.count({ where: { workspaceId } }), 2, 'no client is added');
  },
};
