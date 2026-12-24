const { GROSHLY, assert } = require('../lib/harness.cjs');
const { seedGroshlyProfile, signIn, proxyFinanceApi } = require('../lib/groshly.cjs');

const openingBalance = 200;
const debtAmount = 40;

module.exports = {
  slug: 'groshly-debt',
  name: 'Groshly debt: lend money, see the cash movement, then settle it in full',
  fixtures: { channels: [], adProducts: false },
  async run(ctx) {
    const { db, page, marker } = ctx;
    const { bot, profile } = await seedGroshlyProfile(ctx);
    const debtName = marker + ' loan';
    try {
      const account = await db.financeAccount.create({
        data: { profileId: profile.id, name: marker + ' cash', currency: 'USD', type: 'CASH', openingBalance },
      });
      await page.route(GROSHLY + '/api/finance/context', (route) =>
        route.fulfill({ json: { financeBotId: bot.id } }),
      );
      await proxyFinanceApi(page, GROSHLY);
      await signIn(page, db, bot.id, profile.id);
      await page.goto(GROSHLY + '/app/history');

      await page.getByRole('link', { name: 'Debts', exact: true }).click();
      await page.getByRole('button', { name: 'New debt', exact: true }).click();
      await page.getByPlaceholder('e.g. Alex').fill(debtName);
      await page.locator('input[inputmode="decimal"]').first().fill(String(debtAmount));
      const record = page.getByRole('switch', { name: 'Record in account' });
      if ((await record.getAttribute('aria-checked')) !== 'true') await record.click();
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await page.getByText('Debt created', { exact: true }).waitFor();

      const debt = await db.financeDebt.findFirstOrThrow({ where: { profileId: profile.id, name: debtName } });
      assert.equal(debt.direction, 'OWED_TO_ME');
      assert.equal(debt.status, 'OPEN');
      assert.equal(debt.accountId, account.id);
      assert.equal(Number(debt.amount), debtAmount);
      const lent = await db.financeTransaction.findMany({ where: { profileId: profile.id, deletedAt: null } });
      assert.equal(lent.length, 1, 'one transaction for the lent money');
      assert.equal(lent[0].type, 'EXPENSE');
      assert.equal(Number(lent[0].amount), debtAmount);
      assert.equal(lent[0].id, debt.originTransactionId);

      // Settle the whole debt through the UI.
      await page.getByRole('button', { name: 'Debt details: ' + debtName }).click();
      await page.getByRole('dialog', { name: 'Debt', exact: true })
        .getByRole('button', { name: 'Record repayment' }).click();
      const repayment = page.getByRole('dialog', { name: 'Record repayment' });
      await repayment.getByRole('textbox', { name: 'REPAYMENT AMOUNT' }).fill(String(debtAmount));
      await repayment.getByRole('button', { name: 'Save repayment' }).click();
      await page.getByText('Repayment saved', { exact: true }).waitFor();
      await repayment.waitFor({ state: 'hidden' });

      const settled = await db.financeDebt.findUniqueOrThrow({ where: { id: debt.id } });
      assert.equal(settled.status, 'SETTLED');
      const ledger = await db.financeTransaction.findMany({ where: { accountId: account.id, deletedAt: null } });
      assert.equal(ledger.length, 2, 'lent money and repayment');
      const balance = ledger.reduce((total, tx) =>
        total + (tx.type === 'INCOME' ? 1 : -1) * Number(tx.amount), openingBalance);
      assert.equal(balance, openingBalance);

      await page.evaluate(() => localStorage.removeItem('consumer-finance-react-query-cache'));
      await page.getByRole('link', { name: 'Accounts', exact: true }).click();
      await page.getByRole('button').filter({ hasText: account.name }).getByText('200.00 $', { exact: true }).waitFor();
    } finally {
      await db.$transaction([
        db.financeDebtSettlementReceipt.deleteMany({ where: { profileId: profile.id } }),
        db.financeDebt.deleteMany({ where: { profileId: profile.id } }),
        db.financeTransaction.deleteMany({ where: { profileId: profile.id } }),
      ]);
    }
  },
};
