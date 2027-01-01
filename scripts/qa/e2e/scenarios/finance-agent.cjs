const { ORIGIN, assert, eventually, dayKey, addDays } = require('../lib/harness.cjs');

module.exports = {
  slug: 'finance-agent', name: 'AI > Agents: the finance agent reports the money the dashboard shows',
  fixtures: { channels: ['Alpha'], adProducts: false, locale: 'ru' },
  async run({ page, db, workspaceId }) {
    const account = await db.account.findFirstOrThrow({ where: { workspaceId } });
    const today = dayKey(new Date());
    const row = (type, amount, daysAgo) => ({
      workspaceId, accountId: account.id, type, amount, currency: 'USD', amountInPrimaryCurrency: amount, exchangeRateToPrimary: 1,
      category: 'services', date: new Date(addDays(today, -daysAgo) + 'T12:00:00Z'),
    });
    // 28 days before: 1000 in, nothing out. The last 28 days: 500 in, 900 out.
    await db.transaction.createMany({ data: [row('income', 1000, 40), row('income', 500, 5), row('expense', 900, 5)] });
    // Far in the future: the scheduler of the stack must not start anything by itself.
    await db.agentState.create({ data: { workspaceId, agentKey: 'finance', enabled: true, nextRunAt: new Date(Date.now() + 6048e5) } });
    try {
      await page.goto(`${ORIGIN}/ai/agents`);
      const card = page.getByRole('article', { name: 'Агент финансов' });
      await card.getByRole('button', { name: /Агент финансов/ }).click();
      await card.locator('summary', { hasText: /вручную/i }).click();
      await card.getByRole('button', { name: /Запустить/ }).click();
      const done = await eventually(
        () => db.agentRun.findFirst({ where: { workspaceId, agentKey: 'finance' } }),
        (run) => run?.status === 'SUCCEEDED', 'the finance report');
      assert.equal(Number(done.cost), 0, 'the finance agent spent model money');
      const { report } = done;
      assert.match(report.summary, /Прибыль за 28 дней: -400 USD \(было 1\s000\)/);
      const risks = report.sections.find(({ title }) => title === 'Риски').items;
      assert.ok(risks.includes('Доход упал на 50%') && risks.includes('Появились расходы: 900 USD, раньше их не было'), risks.join('; '));
      assert.equal(await db.transaction.count({ where: { workspaceId } }), 3, 'the agent wrote money');
      await page.reload();
      await card.getByText(/Прибыль за 28 дней/).first().waitFor();
    } finally {
      await db.transaction.deleteMany({ where: { workspaceId } });
    }
  },
};
