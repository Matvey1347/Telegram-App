import type { ComponentProps, ReactNode } from "react";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { accountKeys } from "@/lib/query-keys";
import { FinanceCreateWindow } from "./finance-create-window";
import type { FinanceOverviewEditors } from "./finance-overview-editors";
import { useFinanceEditors } from "./use-finance-editors";

const api = vi.hoisted(() => {
  const ok = <T,>(value: T) => vi.fn().mockResolvedValue(value);
  return {
    accounts: ok([{ id: "cash", name: "Cash" }]),
    categories: ok([{ id: "food", type: "expense" }]),
    members: ok([{ id: "anna" }]),
    createTransaction: ok({ id: "t1" }),
    createTransfer: ok({ id: "tr1" }),
  };
});
vi.mock("@/lib/api", () => ({
  accountsApi: { list: api.accounts },
  transactionCategoriesApi: { listAll: api.categories },
  workspaceMembersApi: { select: api.members },
  transactionsApi: { create: api.createTransaction },
  transfersApi: { create: api.createTransfer },
}));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { timezone: "Europe/Kyiv" } }) }));
vi.mock("@/hooks/use-modal-action", () => ({
  useModalAction: () => ({
    pending: false,
    run: async (action: () => Promise<unknown>) => action().then((value) => ({ status: "success", value }), (error) => ({ status: "error", error })),
  }),
}));
vi.mock("@/lib/features/finance/finance-dashboard-cache", () => ({ invalidateFinanceDashboardSummary: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/features/telegram/telegram-query-invalidation", () => ({ invalidateTelegramChannelCardSummaries: vi.fn().mockResolvedValue(undefined) }));
type EditorProps = ComponentProps<typeof FinanceOverviewEditors>;
const seen = vi.hoisted(() => ({ props: null as unknown }));
vi.mock("./finance-overview-editors", () => ({
  FinanceOverviewEditors: (props: EditorProps) => {
    seen.props = props;
    return props.editor ? <div role="dialog" aria-label={`editor ${props.editor.kind}`} /> : null;
  },
}));

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const wrapper = (queryClient = client()) => function Providers({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
};
const props = () => seen.props as EditorProps;

describe("«Финансы» over any page", () => {
  beforeEach(() => { for (const mock of Object.values(api)) mock.mockClear(); });

  it("asks for accounts and members only while a window that needs them is open", async () => {
    renderHook(() => useFinanceEditors(null, vi.fn()), { wrapper: wrapper() });
    await waitFor(() => expect(api.categories).toHaveBeenCalledOnce());
    expect(api.accounts).not.toHaveBeenCalled();
    expect(api.members).not.toHaveBeenCalled();
  });

  it("opens the expense, income and transfer window with the accounts, categories and members of the Finance page", async () => {
    render(<FinanceCreateWindow onClose={vi.fn()} />, { wrapper: wrapper() });
    expect(screen.getByRole("dialog", { name: "editor money" })).toBeVisible();
    await waitFor(() => expect(props().accounts).toEqual([{ id: "cash", name: "Cash" }]));
    await waitFor(() => expect(props().members).toEqual([{ id: "anna" }]));
    expect(props().categories).toEqual([{ id: "food", type: "expense" }]);
    expect(props()).toMatchObject({ v2: true, timezone: "Europe/Kyiv" });
  });

  it("saves an expense, refreshes the money lists of the page under the window and closes", async () => {
    const queryClient = client();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const onClose = vi.fn();
    render(<FinanceCreateWindow onClose={onClose} />, { wrapper: wrapper(queryClient) });
    const value = { type: "expense", accountId: "cash", amount: 120 };
    await act(async () => props().onSubmit({ kind: "transaction" }, value));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(api.createTransaction).toHaveBeenCalledExactlyOnceWith(value);
    for (const queryKey of [accountKeys.accounts(), accountKeys.transactions()]) expect(invalidate).toHaveBeenCalledWith({ queryKey });
  });

  it("keeps the window open with what was typed when the save fails", async () => {
    api.createTransfer.mockRejectedValueOnce(new Error("offline"));
    const onClose = vi.fn();
    render(<FinanceCreateWindow onClose={onClose} />, { wrapper: wrapper() });
    await act(async () => props().onSubmit({ kind: "transfer" }, { fromAccountId: "cash" }));
    await waitFor(() => expect(api.createTransfer).toHaveBeenCalledOnce());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "editor money" })).toBeVisible();
  });
});
