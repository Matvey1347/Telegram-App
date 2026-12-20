const { addDays, dayKey, assert, eventually } = require('../lib/harness.cjs');
const { sellAd, openDealFromFinance } = require('../lib/ad-sales.cjs');

const WIDTHS = [300, 360, 390, 768];

module.exports = {
  slug: 'deal-narrow', name: 'Deal modal on narrow screens: every placement keeps a visible edit button, no horizontal overflow',
  async run(ctx) {
    const today = dayKey(new Date());
    const advertiser = 'dnr_' + ctx.marker.split('-').pop();
    const titles = ctx.channels.map((channel) => channel.title);
    const sale = await sellAd(ctx, { advertiser, channelTitles: titles, dates: [addDays(today, 3)], paidDay: addDays(today, -1), total: 200 });
    assert.equal(sale.placements.length, titles.length, 'one placement per selected channel');
    await openDealFromFinance(ctx, sale);
    const { page } = ctx;
    const dialog = page.getByRole('dialog');

    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      await dialog.getByText('Placements', { exact: true }).waitFor();
      const result = await eventually(async () => {
        const modal = await dialog.boundingBox();
        const overflow = await dialog.evaluate((el) => {
          // The dialog and its vertical scroller (modal body) must not scroll sideways.
          const nodes = [el, ...el.querySelectorAll('*')].filter((node) => node === el || /auto|scroll/.test(getComputedStyle(node).overflowY));
          const worst = nodes.map((node) => ({ scrollWidth: node.scrollWidth, clientWidth: node.clientWidth })).sort((x, y) => (y.scrollWidth - y.clientWidth) - (x.scrollWidth - x.clientWidth))[0];
          const limit = el.getBoundingClientRect().right;
          const offenders = [...el.querySelectorAll('*')].filter((node) => node.getBoundingClientRect().right > limit + 1)
            .slice(0, 6).map((node) => `${node.tagName.toLowerCase()}.${String(node.className).split(' ').slice(0, 4).join('.')}`);
          return { ...worst, offenders };
        });
        const edits = [];
        for (const title of titles) {
          const button = dialog.getByRole('button', { name: 'Edit placement ' + title, exact: true });
          edits.push({ title, visible: await button.isVisible(), box: await button.boundingBox() });
        }
        return { modal, overflow, edits };
      }, (r) => r.modal && r.edits.every((e) => e.box), `edit buttons laid out at ${width}px`);

      assert.ok(result.overflow.scrollWidth <= result.overflow.clientWidth, `no horizontal overflow at ${width}px (${result.overflow.scrollWidth} > ${result.overflow.clientWidth}; wide: ${result.overflow.offenders.join(' | ')})`);
      for (const { title, visible, box } of result.edits) {
        assert.ok(visible, `edit button for ${title} is visible at ${width}px`);
        assert.ok(box.x >= result.modal.x - 1 && box.x + box.width <= result.modal.x + result.modal.width + 1, `edit button for ${title} is inside the modal horizontally at ${width}px`);
        assert.ok(box.x >= 0 && box.x + box.width <= width, `edit button for ${title} is inside the viewport at ${width}px`);
      }
    }
  },
};
