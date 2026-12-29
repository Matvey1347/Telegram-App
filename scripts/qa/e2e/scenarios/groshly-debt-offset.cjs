const { GROSHLY, assert } = require('../lib/harness.cjs');
const { seedGroshlyProfile, signIn, proxyFinanceApi } = require('../lib/groshly.cjs');

module.exports = {
  slug: 'groshly-debt-offset',
  name: 'Groshly debt offset: pay a debt with an opposite one, in part and in full, without cash',
  fixtures: { channels: [], adProducts: false },
  async run(ctx) {
    const { db, page, marker } = ctx;
    const { bot, profile } = await seedGroshlyProfile(ctx);
    try {
      const account = await db.financeAccount.create({
        data: { profileId: profile.id, name: marker + ' cash', currency: 'USD', type: 'CASH', openingBalance: 200 },
      });
      const createDebt = (direction, name, amount) => db.financeDebt.create({
        data: { profileId: profile.id, accountId: account.id, direction, name: marker + name, amount,
          currency: 'USD', dueAt: new Date(Date.now() + 30 * 86_400_000), scheduleTimezone: 'UTC' },
      });
      const mine = await createDebt('I_OWE', ' mine', 90);
      const theirs = await createDebt('OWED_TO_ME', ' theirs', 40);
      await page.route(GROSHLY + '/api/finance/context', (route) =>
        route.fulfill({ json: { financeBotId: bot.id } }),
      );
      await proxyFinanceApi(page, GROSHLY);
      await signIn(page, db, bot.id, profile.id);
      await page.goto(GROSHLY + '/app/debts');

      const state = async () => {
        const rows = await db.financeDebt.findMany({ where: { profileId: profile.id } });
        return [mine, theirs].map(({ id }) => {
          const row = rows.find((item) => item.id === id);
          return [Number(row.amount), row.status];
        });
      };
      const offset = async (amount) => {
        await page.getByRole('button', { name: 'I owe', exact: true }).click();
        await page.getByRole('button', { name: 'Record repayment', exact: true }).click();
        const repayment = page.getByRole('dialog', { name: 'Record repayment' });
        await repayment.getByRole('button', { name: 'With a debt owed to me' }).click();
        const field = repayment.getByRole('textbox', { name: 'REPAYMENT AMOUNT' });
        if (amount) await field.fill(amount);
        await repayment.getByRole('button', { name: 'Save repayment' }).click();
        await repayment.waitFor({ state: 'hidden' });
      };
      await offset('15');
      assert.deepEqual(await state(), [[75, 'OPEN'], [25, 'OPEN']]);
      // The suggested amount closes the smaller debt.
      await offset();
      assert.deepEqual(await state(), [[50, 'OPEN'], [0, 'SETTLED']]);
      assert.equal(await db.financeTransaction.count({ where: { profileId: profile.id } }), 0);

      await page.getByRole('button', { name: 'Debt details: ' + mine.name }).click();
      const debt = page.getByRole('dialog', { name: 'Debt', exact: true });
      assert.equal(await debt.getByText('Offset: ' + theirs.name).count(), 2);
      await debt.getByRole('button', { name: 'Record repayment' }).click();
      const repayment = page.getByRole('dialog', { name: 'Record repayment' });
      await repayment.waitFor();
      assert.equal(await repayment.getByRole('button', { name: 'With a debt owed to me' }).count(), 0);
    } finally {
      await db.$transaction([
        db.financeDebtSettlementReceipt.deleteMany({ where: { profileId: profile.id } }),
        db.financeDebt.deleteMany({ where: { profileId: profile.id } }),
      ]);
    }
  },
};
