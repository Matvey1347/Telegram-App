const { assert, addDays, dayKey } = require('../lib/harness.cjs');
const { seedGroshlyProfile, signIn, proxyFinanceApi } = require('../lib/groshly.cjs');

const GROSHLY = 'http://localhost:3001';
const openingBalance = 200;
const purchaseAmount = 100;
const debtAmount = 60;
const refundAmount = 25;

async function seedPurchase(ctx, profileId) {
  const { db, marker } = ctx;
  const account = await db.financeAccount.create({
    data: { profileId, name: marker + ' cash', currency: 'USD', type: 'CASH', openingBalance },
  });
  const original = await db.financeTransaction.create({
    data: {
      profileId, accountId: account.id, type: 'EXPENSE', source: 'MINI_APP', currency: 'USD',
      amount: purchaseAmount, economicAmount: purchaseAmount - debtAmount,
      amountInDefaultCurrency: purchaseAmount, exchangeRateToDefault: 1,
      description: marker + ' purchase', occurredAt: new Date(),
    },
  });
  const debt = await db.financeDebt.create({
    data: {
      profileId, accountId: account.id, originTransactionId: original.id,
      direction: 'OWED_TO_ME', name: marker + ' repayment', amount: debtAmount, currency: 'USD',
      dueAt: new Date(addDays(dayKey(new Date()), 7)), scheduleTimezone: 'UTC',
    },
  });
  return { account, original, debt };
}

async function openTransaction(page, description) {
  await page.getByRole('button').filter({ hasText: description }).click();
  return page.getByRole('dialog', { name: 'Transaction details' });
}

module.exports = {
  slug: 'groshly-partial-refund',
  name: 'Groshly partial refund preserves the original purchase and updates repayment history and cash',
  fixtures: { channels: [], adProducts: false },
  async run(ctx) {
    const { db, page } = ctx;
    const { bot, profile } = await seedGroshlyProfile(ctx);
    try {
      const { account, original, debt } = await seedPurchase(ctx, profile.id);
      // The standalone browser host discovers the logical bot through this endpoint.
      await page.route(GROSHLY + '/api/finance/context', (route) =>
        route.fulfill({ json: { financeBotId: bot.id } }),
      );
      await proxyFinanceApi(page, GROSHLY);
      await signIn(page, db, bot.id, profile.id);
      await page.goto(GROSHLY + '/app/history');
      const originalDetails = await openTransaction(page, original.description);
      await originalDetails.getByRole('heading', { name: '− 100.00 $', exact: true }).waitFor();
      await originalDetails.getByRole('button', { name: 'Close', exact: true }).click();

      await page.getByRole('link', { name: 'Debts', exact: true }).click();
      await page.getByRole('button', { name: 'Debt details: ' + debt.name }).click();
      await page.getByRole('dialog', { name: 'Debt', exact: true })
        .getByRole('button', { name: 'Record repayment' }).click();
      const repayment = page.getByRole('dialog', { name: 'Record repayment' });
      await repayment.getByRole('textbox', { name: 'REPAYMENT AMOUNT' }).fill(String(refundAmount));
      await repayment.getByRole('button', { name: 'Save repayment' }).click();
      await page.getByText('Repayment saved', { exact: true }).waitFor();
      await repayment.waitFor({ state: 'hidden' });

      const accountLedger = await db.financeAccount.findUniqueOrThrow({
        where: { id: account.id }, include: { transactions: { where: { deletedAt: null } } },
      });
      const savedDebt = await db.financeDebt.findUniqueOrThrow({ where: { id: debt.id } });
      assert.equal(savedDebt.originTransactionId, original.id);
      assert.equal(savedDebt.status, 'OPEN');
      assert.equal(Number(savedDebt.amount), debtAmount - refundAmount);
      const receipt = await db.financeDebtSettlementReceipt.findMany({ where: { debtId: debt.id } });
      assert.equal(receipt.length, 1, 'one repayment receipt');
      assert.equal(Number(receipt[0].balanceBefore), debtAmount);
      assert.equal(Number(receipt[0].balanceAfter), debtAmount - refundAmount);
      assert.equal(accountLedger.transactions.length, 2, 'one purchase and one refund');
      const savedOriginal = accountLedger.transactions.find((tx) => tx.id === original.id);
      const refund = accountLedger.transactions.find((tx) => tx.id === receipt[0].transactionId);
      assert.equal(Number(savedOriginal.amount), purchaseAmount);
      assert.equal(Number(savedOriginal.economicAmount), purchaseAmount - debtAmount);
      assert.equal(refund.type, 'INCOME');
      assert.equal(refund.purpose, 'REIMBURSEMENT');
      assert.equal(Number(refund.amount), refundAmount);
      const balance = accountLedger.transactions.reduce((total, tx) =>
        total + (tx.type === 'INCOME' ? 1 : -1) * Number(tx.amount), Number(accountLedger.openingBalance));
      assert.equal(balance, openingBalance - purchaseAmount + refundAmount);

      await page.getByRole('link', { name: 'Transactions', exact: true }).click();
      await page.waitForURL(GROSHLY + '/app/history');
      await page.evaluate(() => localStorage.removeItem('consumer-finance-react-query-cache'));
      await page.reload();
      await (await openTransaction(page, original.description))
        .getByRole('heading', { name: '− 100.00 $', exact: true }).waitFor();
      await originalDetails.getByRole('button', { name: 'Close', exact: true }).click();
      const refundDetails = await openTransaction(page, debt.name);
      await refundDetails.getByRole('heading', { name: '+ 25.00 $', exact: true }).waitFor();
      await refundDetails.getByText('Partial repayment', { exact: true }).waitFor();
      for (const [label, expected] of [
        ['Debt', debt.name], ['Applied to debt', '25.00 $'],
        ['Actual spending', '0.00 $'], ['Debt remaining', '35.00 $'],
      ]) {
        const value = refundDetails.getByText(label, { exact: true }).locator('xpath=following-sibling::*[1]');
        assert.equal(await value.innerText(), expected);
      }

      await refundDetails.getByRole('button', { name: 'Close', exact: true }).click();
      await page.getByRole('link', { name: 'Accounts', exact: true }).click();
      const cash = page.getByRole('button').filter({ hasText: account.name });
      await cash.getByText('125.00 $', { exact: true }).waitFor();
    } finally {
      // Delete restrictive foreign-key dependents before the harness workspace cascade.
      await db.$transaction([
        db.financeDebtSettlementReceipt.deleteMany({ where: { profileId: profile.id } }),
        db.financeDebt.deleteMany({ where: { profileId: profile.id } }),
        db.financeTransaction.deleteMany({ where: { profileId: profile.id } }),
      ]);
    }
  },
};
