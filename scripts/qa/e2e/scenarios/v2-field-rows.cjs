const { ORIGIN, assert, eventually } = require('../lib/harness.cjs');

const SIZES = [{ width: 390, height: 844 }, { width: 1440, height: 980 }];
const MONEY = '/finance';
const PROMOS = '/ad-campaigns?section=promo';
/** Each form: its page, what opens it, and the named fields it must have. */
const FORMS = [
  { name: 'account', path: MONEY + '#accounts', open: 'New account', fields: [['textbox', /^Name/], ['button', /^Member: /], ['button', /^Currency: /], ['spinbutton', /^Opening investment/]] },
  { name: 'category', path: MONEY + '#categories', open: 'Add', fields: [['textbox', /^Name/]] },
  { name: 'network', path: '/telegram-channels?tab=networks', open: 'Create network', fields: [['textbox', /^Name/]] },
  { name: 'hypothesis', path: '/ad-campaigns?section=hypotheses', open: 'Create hypothesis', fields: [['textbox', /^Name/]] },
  { name: 'promo', path: PROMOS, open: 'Create promo', fields: [['textbox', /^Internal title/], ['button', /^Member: /], ['button', /^Category: /]] },
];

module.exports = {
  slug: 'v2-fields', name: 'New design: labels in the border, the emoji and the name in one row, and the emoji of an account and a promo saved, changed and removed',
  fixtures: { channels: ['Alpha', 'Beta'], adProducts: false },
  async run({ page, db, workspaceId, marker }) {
    const dialog = page.getByRole('dialog').last();
    const button = (name) => dialog.getByRole('button', { name, exact: true });
    const open = async ({ path, open: opener }) => {
      await page.goto('about:blank'); // an address that differs by its hash alone would not load the page
      await page.goto(ORIGIN + path);
      // Inside the page: the bar at the bottom of a phone has an «Add» of its own.
      const control = page.getByRole('main').getByRole('button', { name: opener, exact: true }).first();
      await control.waitFor({ timeout: 60000 });
      await control.click();
      await dialog.locator('.nx-icon-name-field').waitFor();
    };
    /** Every row and every boxed field of the open form, as the browser has placed them. */
    const measure = () => dialog.evaluate((form) => {
      const box = (item) => item.getBoundingClientRect();
      const shown = (item) => box(item).height > 0;
      return {
        wide: form.scrollWidth - form.clientWidth,
        rows: [...form.querySelectorAll('.nx-icon-name-field')].map((row) => [row.querySelector('button'), row.querySelector('.nx-box-control')].map((item) => ({ top: box(item).top, height: box(item).height, left: box(item).left }))),
        fields: [...form.querySelectorAll('.nx-box')].filter(shown).map((field) => {
          const label = field.querySelector('.nx-box-label');
          return { label: label?.textContent ?? '', height: box(field.querySelector('.nx-box-control')).height, off: label ? box(label).top + box(label).height / 2 - box(field).top : null, lines: Boolean(field.querySelector('textarea')) };
        }),
      };
    });

    for (const theme of ['light', 'dark']) {
      await page.context().addCookies([{ name: 'nexeloq-design-choice', value: 'v2.' + theme, url: ORIGIN }]);
      for (const size of SIZES) {
        await page.setViewportSize(size);
        for (const form of FORMS) {
          const at = (message) => `${form.name}, ${size.width}px, ${theme}: ${message}`;
          await open(form);
          assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme);
          for (const [role, name] of form.fields) await dialog.getByRole(role, { name }).first().waitFor();
          const still = (now, last) => JSON.stringify(now) === JSON.stringify(last);
          let last;
          const places = await eventually(async () => { const now = await measure(), same = still(now, last); last = now; return same ? now : null; }, Boolean, at('the window to stand still'));
          assert.ok(places.wide <= 0, at(`the window is ${places.wide}px too wide`));
          assert.equal(places.rows.length, 1, at('rows with an emoji and a name'));
          const [[emoji, title]] = places.rows;
          assert.ok(Math.abs(emoji.top - title.top) <= 1 && Math.abs(emoji.height - 46) <= 1 && Math.abs(title.height - 46) <= 1 && emoji.left < title.left, at('the emoji and the name are not one row of 46px: ' + JSON.stringify(places.rows)));
          assert.ok(places.fields.length, at('no field has its label in the border'));
          for (const field of places.fields) {
            assert.ok(field.label && Math.abs(field.off) <= 2, at(`the label «${field.label}» is ${field.off}px off the border`));
            assert.ok(field.lines || Math.abs(field.height - 46) <= 1, at(`«${field.label}» is ${field.height}px high`));
          }
        }
      }
    }

    /** Opens the emoji by the keyboard, chooses one and waits until the form may be saved. */
    const choose = async (from, emoji) => {
      await button(from).focus();
      await page.keyboard.press('Enter');
      const search = page.getByPlaceholder('Search icon');
      await search.fill(emoji);
      await page.getByTitle(emoji, { exact: true }).first().click();
      await button('Change icon').waitFor();
    };
    const remove = async () => {
      await button('Change icon').click();
      await page.getByRole('button', { name: 'Remove', exact: true }).click();
    };
    const closed = () => page.getByRole('dialog').waitFor({ state: 'detached' });
    const emojiOf = async (model, where) => (await model.findFirst({ where: { workspaceId, ...where }, include: { icon: true } }))?.icon?.emoji ?? null;

    // An account: the name is required, the focus goes to it, and Enter saves.
    const account = { name: marker + ' wallet' };
    const accountEmoji = () => emojiOf(db.account, account);
    const before = await db.account.count({ where: { workspaceId } });
    await open(FORMS[0]);
    await button('Save').click();
    const name = dialog.getByRole('textbox', { name: /^Name/ });
    await eventually(() => name.evaluate((item) => item === document.activeElement && item.validity.valueMissing), Boolean, 'the focus on the empty required name');
    assert.equal(await db.account.count({ where: { workspaceId } }), before, 'an account without a name was saved');
    await choose('Add icon', 'rocket');
    await button('Change icon').focus();
    await page.keyboard.press('Tab');
    assert.ok(await name.evaluate((item) => item === document.activeElement), 'Tab does not go from the emoji to the name');
    await name.fill(account.name);
    await eventually(() => button('Save').isEnabled(), Boolean, 'the chosen emoji to be ready'); // Enter does nothing before that
    await page.keyboard.press('Enter');
    await closed();
    assert.equal(await accountEmoji(), '🚀');
    const editAccount = async () => {
      await page.getByRole('button', { name: new RegExp(account.name) }).click();
      await dialog.getByRole('button', { name: /^Edit/ }).click();
      await button('Change icon').waitFor();
    };
    await editAccount();
    await choose('Change icon', 'bell');
    await button('Save').click(); // at once: the form waits for the chosen emoji
    await eventually(accountEmoji, (value) => value === '🔔', 'the changed emoji of the account');
    await closed();
    await editAccount();
    await remove();
    await button('Save').click();
    await eventually(accountEmoji, (value) => value === null, 'the removed emoji of the account');

    // A promo: nothing is created without a title; then the same three steps with its emoji.
    const promo = { title: marker + ' promo' };
    const promoEmoji = () => emojiOf(db.promo, promo);
    await open(FORMS[4]);
    const title = dialog.getByRole('textbox', { name: /^Internal title/ });
    assert.ok(await button('Create promo').isDisabled(), 'a promo without a title can be created');
    await title.fill(promo.title);
    await choose('Add emoji', 'rocket');
    await dialog.getByRole('radio', { name: /^Add later/ }).click();
    await button('Create promo').click();
    await eventually(promoEmoji, (value) => value === '🚀', 'the emoji of the new promo');
    const { id } = await db.promo.findFirstOrThrow({ where: { workspaceId, ...promo } });
    const editPromo = async () => {
      await page.goto(ORIGIN + PROMOS + '&promoId=' + id);
      await button('Save promo').waitFor({ timeout: 60000 });
      assert.equal(await title.inputValue(), promo.title);
    };
    await editPromo();
    await choose('Change icon', 'bell');
    await button('Save promo').click();
    await eventually(promoEmoji, (value) => value === '🔔', 'the changed emoji of the promo');
    await editPromo();
    await remove();
    await button('Save promo').click();
    await eventually(promoEmoji, (value) => value === null, 'the removed emoji of the promo');
  },
};
