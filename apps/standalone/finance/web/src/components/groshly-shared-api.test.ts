import { expect, it, vi } from 'vitest';
const http = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('@consumer-finance/web/lib/api/consumer-finance-http', () => ({
  consumerFinanceHttp: http,
  consumerFinanceRoot: (id: string) => `/finance-bots/${id}`,
  consumerRequest: () => ({}),
}));
import { consumerFinanceObligationsApi } from '@consumer-finance/web/lib/api/consumer-finance-obligations-api';
it('posts conversion to the transaction-specific route', async () => {
  http.post.mockResolvedValue({ data: { transaction: { id: 'existing' }, debts: [] } });
  const payload = { accountId: 'account', amount: '40', occurredAt: '2026-12-01T12:00:00Z', participants: [{ name: 'Alex', amount: '10', dueDate: '2026-12-01' }] };
  const result = await consumerFinanceObligationsApi.convertSharedExpense('bot', 'existing', payload);
  expect(http.post).toHaveBeenCalledWith('/finance-bots/bot/debts/shared-expense/existing', payload, {});
  expect(result.transaction.id).toBe('existing');
});
