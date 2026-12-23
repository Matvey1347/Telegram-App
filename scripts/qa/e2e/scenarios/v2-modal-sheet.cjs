const { ORIGIN, assert, eventually } = require('../lib/harness.cjs');

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 980 };

/** Waits out the slide-in, then returns where the window stands. */
async function settledBox(dialog) {
  let previous = '';
  return eventually(async () => {
    const box = await dialog.boundingBox();
    const same = JSON.stringify(box) === previous;
    previous = JSON.stringify(box);
    return same ? box : null;
  }, Boolean, 'a still window');
}

/** Visible tap targets inside the window that are smaller than 44 px. Switches and checkboxes keep their shape. */
const smallTargets = (dialog) => dialog.evaluate((node) => [...node.querySelectorAll(
  'button:not([role="switch"], :has(> .rounded-full.bg-white)), input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]):not([type="file"]), select, textarea',
)].filter((item) => item.getClientRects().length && item.getBoundingClientRect().height < 43.5)
  .map((item) => (item.getAttribute('aria-label') || item.textContent || item.getAttribute('placeholder') || item.tagName).trim().slice(0, 40)));

/** A switch keeps its small shape; its touch zone still reaches 44 px. */
const missedSwitches = (dialog) => dialog.evaluate((node) => [...node.querySelectorAll('[role="switch"]')]
  .filter((item) => item.getClientRects().length).filter((item) => {
    item.scrollIntoView({ block: 'center' });
    const box = item.getBoundingClientRect();
    return [-21, 21].some((shift) => !item.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2 + shift)));
  }).map((item) => item.getAttribute('aria-label') || item.textContent));

/** The date popup opens inside the window: its day buttons must keep their own cells. */
async function checkCalendar(page, dialog, viewport) {
  const where = 'calendar at ' + viewport.width + ' px';
  await dialog.locator('button:has(svg.lucide-calendar-days)').first().click();
  const popup = page.locator('[role="dialog"]:not([data-app-modal])').filter({ has: page.locator('.grid-cols-7') });
  const days = popup.locator('.grid-cols-7').last().locator('button');
  await days.first().waitFor();
  const boxes = await days.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON()));
  boxes.slice(1).forEach((box, index) => {
    if (Math.abs(box.top - boxes[index].top) < 1) assert.ok(boxes[index].right <= box.left + 0.5, where + ': days overlap');
  });
  if (viewport === PHONE) assert.ok(boxes.every((box) => box.width >= 43.5 && box.height >= 43.5), where + ': days under 44 px');
  assert.ok(await popup.evaluate((node) => node.scrollWidth <= node.clientWidth), where + ': wider than the popup');
  if (viewport === PHONE) {
    const clear = await popup.getByRole('button', { name: 'Clear' }).boundingBox();
    assert.ok(clear.width >= 43.5, where + ': Clear is narrower than 44 px');
  }
  await days.nth(15).click();
  await popup.waitFor({ state: 'detached' });
  if (viewport !== PHONE) return;
  // An on-screen keyboard shrinks the visible height: the popup stays above it.
  await dialog.evaluate((node) => node.parentElement.style.setProperty('--modal-vh', '500px'));
  await dialog.locator('button:has(svg.lucide-calendar-days)').first().click();
  const box = await popup.boundingBox();
  assert.ok(box.y >= 0 && box.y + box.height <= 500, where + ': under the keyboard, got ' + JSON.stringify(box));
  await days.nth(15).click();
}

async function check(page, open, label, { calendar = false } = {}) {
  const dialog = page.locator('[data-app-modal]');
  for (const viewport of [PHONE, DESKTOP]) {
    const where = label + ' at ' + viewport.width + ' px';
    await page.setViewportSize(viewport);
    await open();
    await dialog.waitFor({ timeout: 60000 });
    const box = await settledBox(dialog);
    if (viewport === PHONE) {
      assert.ok(Math.abs(box.x) < 1 && Math.abs(box.width - viewport.width) < 1, where + ': full width, got ' + JSON.stringify(box));
      assert.ok(Math.abs(box.y + box.height - viewport.height) < 1, where + ': stands on the bottom edge, got ' + JSON.stringify(box));
      assert.deepEqual(await smallTargets(dialog), [], where + ': tap targets under 44 px');
      const close = await dialog.getByRole('button', { name: 'Close' }).first().boundingBox();
      assert.ok(close.width >= 43.5, where + ': close is 44 px wide');
      assert.deepEqual(await missedSwitches(dialog), [], where + ': switches with a touch zone under 44 px');
    } else {
      assert.ok(Math.abs(box.y - (viewport.height - box.y - box.height)) < 2, where + ': centred, got ' + JSON.stringify(box));
      assert.ok(Math.abs(box.x - (viewport.width - box.x - box.width)) < 2, where + ': centred, got ' + JSON.stringify(box));
    }
    await eventually(() => dialog.evaluate((node) => node.contains(document.activeElement)), Boolean, where + ': focus inside');
    await page.keyboard.press('Shift+Tab');
    assert.ok(await dialog.evaluate((node) => node.contains(document.activeElement)), where + ': focus stays inside');
    if (calendar) await checkCalendar(page, dialog, viewport);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
  }
}

module.exports = {
  slug: 'v2-modal-sheet',
  name: 'New design: "New sale" and a confirmation come from the bottom on a phone and stand in the centre on desktop',
  async run({ page, db, workspaceId, marker }) {
    await page.context().addCookies([{ name: 'nexeloq-appearance', value: 'v2.light', url: ORIGIN }]);
    await check(page, () => page.goto(ORIGIN + '/ad-sales/sales?create-new=sale'), 'New sale', { calendar: true });

    // The member is not part of the workspace cascade: remove the user row afterwards.
    const user = await db.user.create({ data: { email: marker + '-member@example.test', name: marker + ' member', passwordHash: 'synthetic' } });
    try {
      await db.workspaceMember.create({ data: { workspaceId, userId: user.id } });
      await check(page, async () => {
        await page.goto(ORIGIN + '/workspace-members');
        await page.getByRole('tab', { name: /Other members/ }).click({ timeout: 60000 });
        await page.getByRole('button', { name: 'Actions for ' + marker + ' member' }).click({ timeout: 60000 });
        await page.getByRole('menuitem', { name: 'Remove member' }).click();
      }, 'Delete confirmation');
    } finally {
      await db.user.delete({ where: { id: user.id } });
    }
  },
};
