const { ORIGIN, assert, eventually } = require('../lib/harness.cjs');

module.exports = {
  slug: 'v2-sale-client-link',
  name: 'v2: a leads sale opens and marks the link of the client channel chosen on the first step',
  fixtures: { adProducts: false },
  async run({ page, db, workspaceId }) {
    const client = async (displayName, titles, price) => {
      const row = await db.telegramAdvertiser.create({ data: { workspaceId, displayName, manualSalesStatus: 'LEADS', leadUnitPrice: price, leadCurrency: price && 'UAH' } });
      for (const title of titles) {
        const channel = await db.telegramAdvertiserChannel.create({ data: { workspaceId, advertiserId: row.id, title } });
        const path = 't.me/+' + title.toLowerCase() + 'Invite0000';
        await db.telegramAdvertiserLink.create({ data: { workspaceId, advertiserId: row.id, advertiserChannelId: channel.id, channelName: title,
          addedOn: new Date(), url: 'https://' + path, normalizedUrl: path } });
      }
    };
    await client('Aaa Unconfigured', [], null);
    await client('Several Channels', ['General', 'Informer', 'Shadow'], '5');
    await client('Single Channel', ['Discounts'], '5');

    await page.context().addCookies([{ name: 'nexeloq-design-choice', value: 'v2.light', url: ORIGIN }]);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(ORIGIN + '/ad-sales/sales?create-new=sale');
    const window = page.locator('dialog[open]').filter({ hasText: 'Ad sale' });
    await window.getByRole('heading', { name: 'Who bought it?', exact: true }).waitFor({ timeout: 60000 });
    const shot = async (name) => { if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/${name}.png` }); };
    const next = () => window.getByRole('button', { name: /^Next/ }).click();
    const folds = () => window.locator('details.nx-fold').evaluateAll((items) => items.filter((item) => item.querySelector('[role=radio]'))
      .map((item) => [/General|Informer|Shadow|Discounts/.exec(item.querySelector('summary').innerText)?.[0], item.open, Boolean(item.querySelector('[aria-checked=true]'))]));
    const expectFolds = (wanted, what) => eventually(folds, (value) => JSON.stringify(value.sort()) === JSON.stringify(wanted), what);

    await window.getByRole('tab', { name: 'Leads', exact: true }).or(window.getByRole('button', { name: 'Leads', exact: true })).first().click();
    await eventually(() => window.getByRole('article').allInnerTexts(), (value) => value.length === 3 && value[2].includes('Aaa Unconfigured'), 'the unconfigured client to be last');
    const general = window.getByRole('button', { name: /General/ });
    await general.click();
    await eventually(() => general.getAttribute('aria-pressed'), (value) => value === 'true', 'the channel to be chosen');
    assert.equal(await general.evaluate((item) => getComputedStyle(item).backgroundColor), 'rgba(0, 0, 0, 0)', 'the chosen channel has no fill');
    assert.equal(await general.evaluate((item) => getComputedStyle(item).outlineStyle), 'none', 'a click leaves no frame');
    await shot('1-who');

    // Every question up to the post, whatever they are.
    let timed = false;
    const toPost = async () => {
      for (let step = 0; step < 6 && !(await window.getByRole('heading', { name: 'Where is the post?', exact: true }).isVisible()); step += 1) {
        const ours = window.getByRole('checkbox', { checked: false }).first();
        if (await window.getByRole('heading', { name: 'In which channels?', exact: true }).isVisible() && await ours.isVisible()) await ours.click();
        if (!timed && await window.getByRole('heading', { name: 'When and for how long?', exact: true }).isVisible()) {
          timed = true;
          // The day after tomorrow at noon: a sale in the past is not asked for a post.
          const days = window.getByRole('region', { name: 'Day', exact: true }).getByRole('button');
          const chosen = (await days.evaluateAll((items) => items.map((item) => item.getAttribute('aria-pressed')))).indexOf('true');
          if (chosen !== 2) await days.nth(2).click();
          if (chosen >= 0 && chosen !== 2) await days.nth(chosen).click();
          await window.getByRole('textbox', { name: 'Own time', exact: true }).fill('12:00');
          await page.keyboard.press('Tab');
        }
        await next();
        await page.waitForTimeout(700);
      }
      await window.getByRole('heading', { name: 'Where is the post?', exact: true }).waitFor();
    };
    await toPost();
    await window.getByRole('radio', { name: /Write here/ }).click();
    await window.getByPlaceholder('Post text').fill('Join https://t.me/+ownInvite0000');
    await expectFolds([['General', true, true], ['Informer', false, false], ['Shadow', false, false]], 'the chosen channel open with its link');
    await window.getByText("Client's link", { exact: true }).scrollIntoViewIfNeeded();
    await shot('2-post');

    // A choice by hand stays after going back and forth.
    await window.locator('summary').filter({ hasText: 'Informer' }).click();
    await window.getByRole('radio', { name: /informerInvite/ }).click();
    const byHand = [['General', false, false], ['Informer', true, true], ['Shadow', false, false]];
    await expectFolds(byHand, 'the link chosen by hand');
    await window.getByRole('button', { name: 'Back', exact: true }).click();
    await toPost();
    await expectFolds(byHand, 'the link chosen by hand after a return');

    // Another channel on the first step moves the choice; a client with a single link needs none.
    const toWho = async () => {
      for (let step = 0; step < 6 && !(await window.getByRole('heading', { name: 'Who bought it?', exact: true }).isVisible()); step += 1) {
        await window.getByRole('button', { name: 'Back', exact: true }).click();
        await page.waitForTimeout(500);
      }
    };
    await toWho();
    await window.getByRole('button', { name: /Shadow/ }).click();
    await toPost();
    await expectFolds([['General', false, false], ['Informer', false, false], ['Shadow', true, true]], 'the link of the new channel');
    await toWho();
    await window.getByRole('button', { name: /Discounts/ }).click();
    await toPost();
    await expectFolds([['Discounts', true, true]], 'the only link of the client');
    await shot('3-single');
  },
};
