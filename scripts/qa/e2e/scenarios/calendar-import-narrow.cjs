const { ORIGIN, addDays, dayKey, assert } = require('../lib/harness.cjs');

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 980 };

/** Sideways overflow of the modal's scroller, plus the elements that stick out of the dialog. */
const measure = (dialog) => dialog.evaluate((el) => {
  const scrollers = [el, ...el.querySelectorAll('*')].filter((node) => node === el || /auto|scroll/.test(getComputedStyle(node).overflowY));
  const worst = scrollers.map((node) => ({ scrollWidth: node.scrollWidth, clientWidth: node.clientWidth })).sort((x, y) => (y.scrollWidth - y.clientWidth) - (x.scrollWidth - x.clientWidth))[0];
  const limit = el.getBoundingClientRect().right;
  const offenders = [...el.querySelectorAll('*')].filter((node) => node.getBoundingClientRect().right > limit + 1)
    .slice(0, 6).map((node) => `${node.tagName.toLowerCase()}.${String(node.className).split(' ').slice(0, 4).join('.')}`);
  return { ...worst, offenders };
});

const assertFits = (result, stage) => assert.ok(result.scrollWidth <= result.clientWidth,
  `no horizontal overflow ${stage} (${result.scrollWidth} > ${result.clientWidth}; wide: ${result.offenders.join(' | ')})`);

/** The first frame after opening can still be settling, so give it 3s; a real overflow stays and is reported. */
async function settled(dialog) {
  let result = await measure(dialog);
  for (let attempt = 0; attempt < 20 && result.scrollWidth > result.clientWidth; attempt++) {
    await dialog.page().waitForTimeout(150);
    result = await measure(dialog);
  }
  return result;
}

module.exports = {
  // The bug was found in the Russian UI: its labels are the widest.
  slug: 'calendar-import', name: 'Calendar import: header buttons stay on one row at 1440px, modal fits a 390px phone before and after the plan loads',
  fixtures: { channels: ['Alpha'], adProducts: false, locale: 'ru' },
  async run(ctx) {
    const { page, db, workspaceId, channels: [channel] } = ctx;
    const member = await db.workspaceMember.findFirstOrThrow({ where: { workspaceId } });
    const posts = await Promise.all([1, 2].map((n) => {
      const title = `${ctx.marker} post ${n} with a deliberately long title that cannot fit a phone row`;
      return db.telegramManagedPost.create({ data: { workspaceId, telegramChannelId: channel.id, assignedMemberId: member.id, title, text: title, status: 'DRAFT' } });
    }));

    // A short channel name, as in production: a long one widens the selector and hides the wrap.
    await db.telegramChannel.update({ where: { id: channel.id }, data: { title: 'Test 2' } });

    await page.setViewportSize(DESKTOP);
    await page.goto(`${ORIGIN}/telegram-posts/${channel.id}/calendar`);
    const open = page.getByRole('button', { name: 'Календарь', exact: true }).first();
    const importButton = page.getByRole('button', { name: 'Импорт', exact: true }).first();
    await open.waitFor();
    const [importBox, calendarBox] = [await importButton.boundingBox(), await open.boundingBox()];
    assert.equal(calendarBox.y, importBox.y, `header buttons are on one row at ${DESKTOP.width}px`);

    await page.setViewportSize(PHONE);
    await open.click();
    const dialog = page.getByRole('dialog').first();
    const chooseFile = dialog.locator('input[type="file"]').first();
    await chooseFile.waitFor({ state: 'attached' });
    assertFits(await settled(dialog), 'before the plan loads');

    const day = addDays(dayKey(new Date()), 3);
    const plan = { items: posts.map((post, index) => ({ postId: post.id, date: day, time: `1${index}:00` })) };
    await chooseFile.setInputFiles({ name: 'plan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(plan)) });
    const schedule = dialog.getByRole('button', { name: `Запланировать публикации: ${posts.length}` });
    await schedule.waitFor();
    assertFits(await settled(dialog), 'after the plan loads');

    const visible = [schedule, dialog.getByRole('button', { name: 'Группы' }), dialog.getByRole('button', { name: /Повторный импорт/ })];
    for (const button of visible) {
      const box = await button.boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= PHONE.width, `button is inside the ${PHONE.width}px viewport: ${await button.innerText()}`);
    }
  },
};
