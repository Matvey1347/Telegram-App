import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import type { ComponentType } from 'react';
import { GroshlyApp } from '@finance-web/groshly/main';
import { initial, today } from '@finance-web/groshly/data';
import { groshlyLedgerActions } from '@finance-web/components/groshly-finance/ledger-actions';
import type { GroshlyReadModel } from '@finance-web/components/groshly-finance/use-read-model';
import { consumerFinanceObligationsApi } from '@consumer-finance/web/lib/api/consumer-finance-obligations-api';
import { consumerFinanceLedgerApi } from '@consumer-finance/web/lib/api/consumer-finance-ledger-api';

const App = GroshlyApp as ComponentType<{ initialData: ReturnType<typeof initial>; onSaveLedgerEntry: ReturnType<typeof groshlyLedgerActions>["saveLedgerEntry"] }>;
beforeEach(() => {
  localStorage.clear(); window.history.replaceState(null, '', '/');
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
});
it('converts from the real editor once and retains values after an API error', async () => {
  const data = initial(); data.onboarded = true; data.lang = 'en'; data.splitExpenses = true;
  data.transactions = [{ id: 'existing', type: 'expense', purpose: 'ORDINARY', title: 'Dinner', amount: 100, accountId: data.accounts[0].id, categoryId: data.categories.find(c => c.type === 'expense')!.id, date: today(), currency: data.accounts[0].currency }] as never;
  let reject!: (e: Error) => void;
  const convert = vi.spyOn(consumerFinanceObligationsApi, 'convertSharedExpense').mockImplementation(() => new Promise((_, fail) => { reject = fail; }));
  const create = vi.spyOn(consumerFinanceObligationsApi, 'createSharedExpense');
  const update = vi.spyOn(consumerFinanceLedgerApi, 'updateTransaction');
  const model = { financeData: { data: { authenticated: true } }, obligations: { data: { debts: { items: [] } } }, queryClient: new QueryClient() } as unknown as GroshlyReadModel;
  const save = groshlyLedgerActions('bot', model).saveLedgerEntry;
  render(<App initialData={data} onSaveLedgerEntry={save} />);
  fireEvent.click(screen.getByRole('button', { name: /Activity/ }));
  fireEvent.click(screen.getByRole('button', { name: /Dinner/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  fireEvent.click(screen.getByRole('switch'));
  fireEvent.change(screen.getByRole('textbox', { name: 'SHARE' }), { target: { value: '25' } });
  fireEvent.change(screen.getByPlaceholderText('e.g. Alex'), { target: { value: 'Alex' } });
  const button = screen.getByRole('button', { name: 'Save changes' });
  fireEvent.click(button); fireEvent.click(button);
  expect(convert).toHaveBeenCalledOnce();
  expect(convert).toHaveBeenCalledWith('bot', 'existing', expect.objectContaining({ participants: [expect.objectContaining({ name: 'Alex', amount: '25' })] }));
  expect(create).not.toHaveBeenCalled(); expect(update).not.toHaveBeenCalled();
  reject(new Error('offline'));
  expect(await screen.findByText(/Could not save the shared expense/)).toBeInTheDocument();
  expect(screen.getByPlaceholderText('e.g. Alex')).toHaveValue('Alex');
  expect(screen.getByRole('textbox', { name: 'SHARE' })).toHaveValue('25');
  await waitFor(() => expect(button).toBeEnabled());
  vi.restoreAllMocks();
});

it('refreshes the existing snapshot after a successful conversion', async () => {
  const refreshSnapshot = vi.fn().mockResolvedValue('fresh');
  const convert = vi.spyOn(consumerFinanceObligationsApi, 'convertSharedExpense').mockResolvedValue({} as never);
  const model = { financeData: { data: { authenticated: true } }, obligations: { data: { debts: { items: [] } } }, queryClient: new QueryClient(), refreshSnapshot } as unknown as GroshlyReadModel;
  const result = await groshlyLedgerActions('bot', model).saveLedgerEntry({ editing: { id: 'existing' }, draft: { accountId: 'account', fromId: 'account', toId: '', type: 'expense', amount: '40', title: 'Meal', date: '2026-12-01', sharedEnabled: true, sharedRows: [{ person: 'Alex', amount: '10', debtId: 'new' }] } });
  expect(convert).toHaveBeenCalledOnce(); expect(refreshSnapshot).toHaveBeenCalledOnce(); expect(result).toBe('fresh');
  vi.restoreAllMocks();
});
