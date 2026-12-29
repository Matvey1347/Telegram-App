import "@/components/ui/v2/dialog-test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render as renderPlain, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { useCreateRequest } from "@/hooks/use-create-request";
import { accountsApi, transactionCategoriesApi, transactionsApi, transfersApi } from "@/lib/api";
import { InternalFinanceOverview, type SaleWindowProps } from "../internal-finance-overview";
import ruCommon from "@/i18n/locales/ru/common";
import { I18nProvider } from "@/providers/i18n-provider";
import styles from "./money.module.css";

const session = vi.hoisted(() => ({ design: "v2", access: { isOwner: true, permissionKeys: [] as string[] } }));
vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance: { design: session.design } }) }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { primaryCurrency: "USD", access: session.access } }) }));
vi.mock("@/hooks/use-create-request", () => ({ useCreateRequest: vi.fn() }));
const { pushToast } = vi.hoisted(() => ({ pushToast: vi.fn() }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast }) }));
vi.mock("@/lib/api", () => {
  const page = (items: unknown[]) => async () => ({ items, pagination: { totalItems: items.length, totalPages: 1 } });
  const account = { id: "bank", name: "Bank", balance: 12, currency: "USD", isActive: true };
  const archived = { id: "old", name: "Archived", currency: "USD", isActive: false };
  const transfer = { id: "transfer", fromAccount: archived, toAccount: account, fromAccountId: "old",
    toAccountId: "bank", fromCurrency: "USD", toCurrency: "USD", fromAmount: 100, toAmount: 100,
    date: "2026-01-03", description: "Move funds" };
  const payment = { saleId: "a b", saleTitle: "Sale invoice", kind: "payment", status: "ACTIVE", paidAt: "2026-01-03", allocations: [] };
  const receipts = [payment, { ...payment, saleTitle: "Void invoice", status: "VOIDED" },
    { ...payment, saleTitle: "Refund", kind: "reversal", status: "VOIDED", paidAt: "2026-01-01" },
    { ...payment, saleTitle: "Mismatch", paidAt: "2026-01-02" }];
  const categories = ["income", "expense"].map(type => ({ id: type, type, name: type, isSystem: false }));
  const operations = categories.map(({ type }) => ({
    id: type, accountId: archived.id, account: archived, type, categoryId: type, category: type,
    categoryRef: { name: type, iconPresentation: { type: "unicode", value: "🏁" } },
    description: "Manual " + type, amount: 27, currency: "USD", date: "2026-01-03",
  }));
  return {
    iconsApi: { upload: vi.fn(), createCustom: vi.fn(), createTemporaryImage: vi.fn() },
    telegramChannelsApi: { select: async () => [] }, workspaceMembersApi: { select: async () => [] },
    withQuietApiFeedback: (action: () => Promise<unknown>) => action(),
    getDashboardSummary: async () => ({ primaryCurrency: "USD", advertisingRevenueForPeriod: 100, cashFlowForPeriod: { expenses: 150 } }),
    accountsApi: { listPage: vi.fn(({ scope }: { scope?: string }) => page([scope === "archived" ? archived : account])()), update: vi.fn(), balances: async () => [account], list: async () => [account] },
    transactionCategoriesApi: { listAll: vi.fn(async () => categories), create: vi.fn(async value => ({ id: "new", ...value })), update: vi.fn(async (id, value) => ({ ...categories.find(item => item.id === id), ...value })), remove: vi.fn() },
    transfersApi: { listPage: vi.fn(page([transfer])), update: vi.fn(), remove: vi.fn() }, currenciesApi: { getSettings: vi.fn() },
    transactionsApi: { update: vi.fn(), remove: vi.fn(), listPage: vi.fn(page([...operations, ...receipts.map(adSalePayment => ({
      id: adSalePayment.saleTitle, account, type: adSalePayment.kind === "reversal" ? "expense" : "income",
      amount: 12, currency: "USD", date: "2026-01-03", adSalePayment,
    }))])) },
  };
});

afterEach(() => {
  dealGone = false;
  session.design = "v2";
  session.access = { isOwner: true, permissionKeys: [] };
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

function openMoney(hash = "accounts", locale?: "ru") {
  window.history.replaceState(null, "", "/finance#" + hash);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  const page = <QueryClientProvider client={new QueryClient()}><InternalFinanceOverview saleWindow={SaleWindow} /></QueryClientProvider>;
  if (locale) renderPlain(<I18nProvider initialLocale={locale} preloadedCatalogs={{ common: ruCommon }}>{page}</I18nProvider>);
  else render(page);
}
let dealGone = false;
function SaleWindow({ saleId, onClose, fallback }: SaleWindowProps) {
  return dealGone ? fallback : <div role="dialog" aria-label={"Deal " + saleId}><button onClick={onClose}>Close deal</button></div>;
}

it("opens one switchable window for the menu's Finance and the single window for an old expense link", async () => {
  openMoney();
  const [kinds, open] = vi.mocked(useCreateRequest).mock.lastCall!;
  expect(kinds).toEqual(["finance", "expense", "income", "transfer"]);
  act(() => open("finance", null));
  const window = within(await screen.findByRole("dialog", { name: "Finance" }));
  expect(window.getByRole("button", { name: "Record expense" })).toBeInTheDocument();
  fireEvent.click(window.getByRole("button", { name: "Transfer" }));
  expect(await screen.findByRole("heading", { name: "How much to transfer?" })).toBeInTheDocument();
  act(() => open("expense", null));
  expect(await screen.findByRole("dialog", { name: "Expense" })).toBeInTheDocument();
  expect(screen.queryByRole("group", { name: "What to record" })).not.toBeInTheDocument();
});

it.each([
  ["", "Accounts", "Bank"], ["analytics", "Accounts", "Bank"], ["manage", "Accounts", "Bank"],
  ["categories", "Categories", "expense"], ["transactions", "Operations", "Manual income"], ["transfers", "Operations", "Archived → Bank"],
])("shows the list of the tab on the page for #%s", async (hash, tab, row) => {
  openMoney(hash);
  const tabs = within(screen.getByRole("navigation", { name: "Money" }));
  expect(["button", "link"].flatMap(role => tabs.queryAllByRole(role)).map(item => item.textContent)).toEqual(["Accounts", "Categories", "Operations"]);
  expect(tabs.getByRole("button", { name: tab })).toHaveAttribute("aria-current", "page");
  expect((await screen.findAllByText(row))[0]).toBeVisible();
  expect(!!screen.queryByRole("dialog")).toBe(hash === "transfers");
});

it("points income up to the right, expenses down to the left and says it in words", async () => {
  openMoney("transactions");
  expect(await screen.findAllByText("🏁")).toHaveLength(2);
  const arrow = async (name: RegExp) => within(await screen.findByRole("button", { name })).getByRole("img").firstElementChild;
  expect(await arrow(/^Income.*Manual income/)).toHaveClass("lucide-arrow-up-right");
  expect(await arrow(/^Expense.*Manual expense/)).toHaveClass("lucide-arrow-down-left");
  fireEvent.click(screen.getByText("Manual expense"));
  expect(within(screen.getByRole("dialog", { name: "Operation" })).getByRole("img", { name: "Expense" }).firstElementChild)
    .toHaveClass("lucide-arrow-down-left");
});

it("draws every icon of a list in one size and without a plate", async () => {
  // The test runner does not load styles, so the rules of the module are put on the page under the names the elements have.
  const css = readFileSync(resolve(__dirname, "money.module.css"), "utf8").replaceAll(".icon", "." + styles.icon);
  const sheet = document.head.appendChild(document.createElement("style"));
  sheet.textContent = css + ".h-7 { height: 28px } .w-7 { width: 28px } .bg-neutral-800 { background: gray } .\\!bg-transparent { background: none !important }";
  const page = await accountsApi.listPage({} as never);
  const [bank] = page.items;
  vi.mocked(accountsApi.listPage).mockResolvedValueOnce({ ...page, items: [bank, { ...bank, id: "flag", name: "Flag", iconPresentation: { type: "unicode", value: "🏁" } }] } as never);
  openMoney("accounts");
  const icon = async (name: RegExp) => {
    const first = (await screen.findByRole("button", { name })).firstElementChild!;
    return getComputedStyle(first.classList.contains(styles.icon) ? first : first.firstElementChild!);
  };
  for (const style of [await icon(/Bank/), await icon(/Flag/)]) {
    expect([style.width, style.height]).toEqual(["28px", "28px"]);
    expect(style.backgroundColor).toMatch(/^(|none|transparent|rgba\(0, 0, 0, 0\))$/);
  }
  sheet.remove();
});

it("opens account operations, marks payments of deals and offers all three recording paths", async () => {
  openMoney();
  fireEvent.click(await screen.findByText("Bank"));
  fireEvent.click(screen.getByRole("button", { name: /^Account operations/ }));
  await waitFor(() => expect(transactionsApi.listPage).toHaveBeenCalledWith(expect.objectContaining({ accountId: "bank" })));
  expect(await screen.findByRole("button", { name: /Void invoice/ })).toHaveTextContent("Voided payment");
  expect(screen.getByRole("button", { name: /Refund/ })).toHaveTextContent("Payment reversal");
  expect(screen.getByRole("button", { name: /Mismatch/ })).toHaveTextContent("Requires review");
  expect(screen.getAllByText(/Requires review/)).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  for (const name of ["Income", "Expense", "Transfer between accounts"]) {
    expect(within(screen.getByRole("dialog")).getByRole("button", { name })).toBeVisible();
  }
});

it("opens the deal of an advertising payment and returns to the same list and filters", async () => {
  openMoney("transactions");
  await screen.findByText("Manual income");
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Operations" })).getByRole("button", { name: "Income" }));
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  fireEvent.click(await screen.findByRole("button", { name: /Sale invoice/ }));
  expect(screen.getByRole("dialog", { name: "Deal a b" })).toBeVisible();
  expect(screen.queryByRole("dialog", { name: "Operation" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Close deal" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(window.location.hash).toBe("#transactions");
  expect(screen.getByRole("button", { name: "Remove filter: income only" })).toBeVisible();
  await waitFor(() => expect(screen.getByRole("button", { name: /Sale invoice/ })).toHaveFocus());
});

it("keeps the plain window for an advertising payment whose deal cannot be opened", async () => {
  dealGone = true;
  openMoney("transactions");
  fireEvent.click(await screen.findByRole("button", { name: /Sale invoice/ }));
  const plain = screen.getByRole("dialog", { name: "Operation" });
  expect(plain).toHaveTextContent("Sale invoice");
  // The payment belongs to the deal: Finance cannot delete it.
  expect(within(plain).queryByRole("button", { name: "Delete operation" })).toBeNull();
});

it("names what the system recorded in the language of the interface and leaves the rest as written", async () => {
  const page = await transactionsApi.listPage({} as never);
  const base = page.items[0];
  const row = (id: string, name: string, more = {}) => ({ ...base, id, description: undefined, category: name,
    categoryRef: { id, name, type: "income", isSystem: true }, adSalePayment: null, ...more });
  const deal = (more: object) => ({ adSalePayment: { ...page.items.at(-1)!.adSalePayment, saleTitle: "Ad sale", ...more } });
  const system = (description: string) => ({ description, systemDescription: true });
  const own = { categoryRef: { id: "own", name: "Salary", type: "income", isSystem: false } };
  vi.mocked(transactionsApi.listPage).mockResolvedValueOnce({ ...page, items: [
    row("1", "Ad Sales", deal({ untitled: true })), row("2", "Investment", system("Opening investment")),
    row("3", "Investment", system("Investment from Mary")), row("4", "Investment"),
    // The same words from a member stay as they were typed.
    row("5", "Ad Sales", deal({})), row("6", "Investment", { description: "Opening investment" }),
    row("7", "Investment", { description: "Investment from Ann" }), row("8", "Salary", own),
    row("9", "Advertising", { categoryRef: undefined }),
  ] } as never);
  openMoney("transactions", "ru");
  for (const name of ["Начальная инвестиция", "Инвестиция: Mary", "Инвестиция",
    "Ad sale", "Opening investment", "Investment from Ann", "Salary", "Advertising"])
    expect(await screen.findByText(name)).toBeVisible();
  expect(screen.getByRole("button", { name: /Доход Реклама/ })).toBeVisible();
});

it("names the client of an advertising payment unless the deal has a name of its own", async () => {
  const page = await transactionsApi.listPage({} as never);
  const payment = page.items.at(-1)!;
  const deal = (id: string, more: object) => ({ ...payment, id, adSalePayment: { ...payment.adSalePayment, saleTitle: "Ad sale", untitled: true, ...more } });
  vi.mocked(transactionsApi.listPage).mockResolvedValueOnce({ ...page, items: [
    deal("1", { client: "Анна К.", dealKind: "PLACEMENT" }), deal("2", { client: "Олег", dealKind: "LEADS" }),
    deal("3", { client: "Мария", dealKind: "PLACEMENT", saleTitle: "Осенний пакет", untitled: undefined }),
  ] } as never);
  openMoney("transactions", "ru");
  for (const name of ["Реклама · Анна К.", "Заявки · Олег", "Осенний пакет"]) expect(await screen.findByText(name)).toBeVisible();
  expect(screen.queryByText(/Мария/)).toBeNull();
});

it("tells apart the categories that read the same after translation", async () => {
  const category = (id: string, name: string, type: string, isSystem: boolean) => ({ id, name, type, isSystem });
  vi.mocked(transactionCategoriesApi.listAll).mockResolvedValueOnce([
    category("1", "Advertising", "expense", true), category("2", ruCommon["money.categoryAdvertising"], "income", false),
    category("3", "Salary", "expense", true), category("4", ruCommon["money.categorySalary"], "expense", false),
  ] as never);
  openMoney("transactions", "ru");
  fireEvent.click(await screen.findByRole("button", { name: ruCommon["common.filters"] }));
  const name = ruCommon["money.categoryAdvertising"];
  for (const key of ["money.expenseCategory", "money.incomeCategory"] as const)
    expect(await screen.findByRole("button", { name: ruCommon[key].replace("{name}", name) })).toBeVisible();
  // Both are expenses, so the system one keeps its stored name.
  for (const own of ["Salary", ruCommon["money.categorySalary"]]) expect(screen.getByRole("button", { name: own })).toBeVisible();
  // The filter left on the page is named the same way as the choice.
  fireEvent.click(screen.getByRole("button", { name: "Salary" }));
  expect(await screen.findByRole("button", { name: ruCommon["money.removeFilter"].replace("{name}", "Salary") })).toBeInTheDocument();
});

it("edits both sides of a matching transfer and deletes it from the transfers list", async () => {
  openMoney("transfers");
  const open = async () => fireEvent.click(await screen.findByRole("button", { name: /Archived → Bank/ }));
  await open();
  fireEvent.click(screen.getByRole("button", { name: /^Edit/ }));
  const amount = await screen.findByRole("textbox", { name: "Amount" });
  expect(screen.getByRole("button", { name: "From account" })).toHaveTextContent("Archived");
  fireEvent.change(amount, { target: { value: "150" } });
  expect(screen.getByRole("textbox", { name: "Received" })).toHaveValue("150");
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(transfersApi.update).toHaveBeenCalledWith("transfer",
    expect.objectContaining({ fromAmount: 150, toAmount: 150, fromAccountId: "old", toAccountId: "bank" })));
  await waitFor(() => expect(screen.queryByRole("textbox", { name: "Amount" })).toBeNull());
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Delete transfer" }));
  await waitFor(() => expect(transfersApi.remove).toHaveBeenCalledWith("transfer"));
});

it.each(["income", "expense"])("edits and deletes manual %s from the operation detail", async type => {
  openMoney("transactions");
  const open = async () => fireEvent.click(await screen.findByText("Manual " + type));
  await open();
  fireEvent.click(screen.getByRole("button", { name: /^Edit/ }));
  const amount = await screen.findByRole("textbox", { name: "Amount" });
  expect(screen.getByRole("button", { name: type === "income" ? "To account" : "From account" })).toHaveTextContent("Archived");
  fireEvent.change(amount, { target: { value: "30" } });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(transactionsApi.update).toHaveBeenCalledWith(type,
    expect.objectContaining({ type, amount: 30, accountId: "old" })));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await open();
  fireEvent.click(await screen.findByRole("button", { name: "Delete operation" }));
  await waitFor(() => expect(transactionsApi.remove).toHaveBeenCalledWith(type));
});

it("opens the calendar from any point of the period control", async () => {
  openMoney("transactions");
  await screen.findByText("Manual income");
  expect(screen.queryByText(/^Received/)).toBeNull();
  const add = screen.getByRole("button", { name: "Add" });
  expect(add.compareDocumentPosition(screen.getByRole("button", { name: "Filters" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  const button = within(screen.getByRole("dialog", { name: "Operations" })).getByRole("button", { name: "Select From" });
  // The styles are not loaded here, so the size comes from the rule of the class the button really has.
  expect(styles.dateButton).toBeTruthy();
  expect(button).toHaveClass(styles.dateButton);
  const css = readFileSync(resolve(__dirname, "money.module.css"), "utf8");
  const rule = (name: string) => css.match(new RegExp(`${name} \\{([^}]*)\\}`))![1];
  expect(Number(rule("\\.dateButton").match(/min-height: (\d+)px/)?.[1])).toBeGreaterThanOrEqual(44);
  // The name lies over the button without taking its presses, and nothing else around it has a size of its own.
  expect(rule("\\.date > span")).toContain("pointer-events: none");
  expect(rule("\\.date")).not.toMatch(/padding|height/);
  fireEvent.click(button);
  expect(screen.getByRole("dialog", { name: "Select start date" })).toBeInTheDocument();
});

it("speaks the language of the interface in the empty period and after saving", async () => {
  openMoney("transactions", "ru");
  fireEvent.click(await screen.findByText("Manual income"));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Операция" })).getByRole("button", { name: /^Изменить/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Сохранить изменения" }));
  await waitFor(() => expect(pushToast).toHaveBeenCalledWith("Сохранено", "success"));
  fireEvent.click(screen.getByRole("button", { name: "Фильтры" }));
  // Neither end of the period asks for the other one.
  expect(within(screen.getByRole("dialog", { name: "Операции" })).getAllByText("Любая дата")).toHaveLength(2);
});

it("filters operations from the window and clears each choice by its own chip", async () => {
  openMoney("transactions");
  await screen.findByText("Manual income");
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  const window = screen.getByRole("dialog", { name: "Operations" });
  fireEvent.click(within(window).getByRole("button", { name: "Expenses" }));
  fireEvent.click(await within(window).findByRole("button", { name: "Bank" }));
  // A category of the other type cannot be combined with the chosen one.
  expect(within(window).queryByRole("button", { name: "income" })).toBeNull();
  fireEvent.click(within(window).getByRole("button", { name: "expense" }));
  await waitFor(() => expect(transactionsApi.listPage).toHaveBeenLastCalledWith(
    expect.objectContaining({ type: "expense", accountId: "bank", categoryId: "expense" })));
  fireEvent.click(within(window).getByRole("button", { name: "Close" }));
  for (const name of ["Bank", "expenses only", "expense"])
    fireEvent.click(screen.getByRole("button", { name: "Remove filter: " + name }));
  await waitFor(() => expect(vi.mocked(transactionsApi.listPage).mock.lastCall?.[0]).not.toHaveProperty("type"));
  expect(screen.queryByRole("button", { name: /Remove filter/ })).toBeNull();
});

it("opens all operations for an account after another category was selected", async () => {
  openMoney("transactions");
  await screen.findByText("Manual income");
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  const filters = screen.getByRole("dialog", { name: "Operations" });
  fireEvent.click(await within(filters).findByRole("button", { name: "expense" }));
  await waitFor(() => expect(transactionsApi.listPage).toHaveBeenLastCalledWith(expect.objectContaining({ categoryId: "expense" })));
  fireEvent.click(within(filters).getByRole("button", { name: "Close" }));
  fireEvent.click(screen.getByRole("button", { name: "Accounts" }));
  fireEvent.click(await screen.findByText("Bank"));
  fireEvent.click(screen.getByRole("button", { name: /^Account operations/ }));
  await waitFor(() => {
    const params = vi.mocked(transactionsApi.listPage).mock.lastCall?.[0];
    expect(params).toEqual(expect.objectContaining({ accountId: "bank" }));
    expect(params).not.toHaveProperty("categoryId");
  });
  expect(screen.queryByRole("button", { name: "Remove filter: expense" })).toBeNull();
});

it.each(["accounts", "categories"])("omits the Money menu on %s", tab => {
  openMoney(tab);
  expect(screen.queryByRole("button", { name: "More" })).toBeNull();
});

it("returns from a bookmarked transfers list to the underlying tab", async () => {
  openMoney("categories/transfers");
  const list = await screen.findByRole("dialog", { name: "Transfers between accounts" });
  expect(window.location.hash).toBe("#categories/transfers");
  fireEvent.click(within(list).getByRole("button", { name: "Close" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(window.location.hash).toBe("#categories");
});

it.each([["income", "Income"], ["expense", "Expenses"]])(
  "adds, edits and deletes a category of %s on its tab", async (type, title) => {
    openMoney("categories");
    fireEvent.click(screen.getByRole("button", { name: title }));
    expect(screen.getAllByRole("region")).toHaveLength(1);
    const list = within(screen.getByRole("region", { name: title }));
    const name = async (value: string) => {
      const field = await waitFor(() => document.querySelector<HTMLInputElement>('[role="dialog"] input[name="name"]') ?? Promise.reject(new Error("no form")));
      fireEvent.change(field, { target: { value } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    };
    fireEvent.click(list.getByRole("button", { name: "Add" }));
    await name("New one");
    await waitFor(() => expect(transactionCategoriesApi.create).toHaveBeenLastCalledWith(expect.objectContaining({ name: "New one", type })));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const open = async () => fireEvent.click(await list.findByRole("button", { name: type }));
    await open();
    fireEvent.click(screen.getByRole("button", { name: /^Edit/ }));
    await name("Renamed");
    await waitFor(() => expect(transactionCategoriesApi.update).toHaveBeenLastCalledWith(type, expect.objectContaining({ name: "Renamed" })));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Delete category" }));
    await waitFor(() => expect(transactionCategoriesApi.remove).toHaveBeenLastCalledWith(type));
  });

it("closes an editor when its underlying window is dismissed or navigated away", async () => {
  openMoney("transfers");
  const list = await screen.findByRole("dialog", { name: "Transfers between accounts" });
  fireEvent.click(within(list).getByRole("button", { name: "New transfer" }));
  expect(await screen.findByRole("heading", { name: "How much to transfer?" })).toBeInTheDocument();
  fireEvent(list, new Event("cancel", { bubbles: false, cancelable: true }));
  await waitFor(() => expect(screen.queryByRole("heading", { name: "How much to transfer?" })).toBeNull());
  expect(screen.getByRole("dialog", { name: "Transfers between accounts" })).toBeInTheDocument();
  fireEvent.click(within(list).getByRole("button", { name: "New transfer" }));
  await screen.findByRole("heading", { name: "How much to transfer?" });
  act(() => { window.location.hash = "transactions"; window.dispatchEvent(new HashChangeEvent("hashchange")); });
  await waitFor(() => expect(screen.queryByRole("heading", { name: "How much to transfer?" })).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  expect(screen.getByRole("dialog", { name: "Record money" })).toBeInTheDocument();
});

it("shows the category loading state once while both groups load", async () => {
  vi.mocked(transactionCategoriesApi.listAll).mockReturnValueOnce(new Promise(() => {}));
  openMoney("categories");
  await screen.findByRole("region", { name: "Expenses" });
  expect(screen.getAllByText("…", { selector: "[role=status]" })).toHaveLength(1);
});

it("keeps a transfer editor and its entered amount when navigation is attempted during a failed save", async () => {
  let fail!: (reason: Error) => void;
  vi.mocked(transfersApi.update).mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
  openMoney("transfers");
  fireEvent.click(await screen.findByRole("button", { name: /Archived → Bank/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Edit/ }));
  const amount = await screen.findByRole("textbox", { name: "Amount" });
  fireEvent.change(amount, { target: { value: "150" } });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(transfersApi.update).toHaveBeenCalled());
  const list = screen.getByRole("dialog", { name: "Transfers between accounts" });
  fireEvent(list, new Event("cancel", { bubbles: false, cancelable: true }));
  act(() => { window.location.hash = "transactions"; window.dispatchEvent(new HashChangeEvent("hashchange")); });
  await act(async () => { fail(new Error("save failed")); });
  expect(screen.getByRole("textbox", { name: "Amount" })).toHaveValue("150");
  expect(screen.getByRole("dialog", { name: "Transfers between accounts" })).toBeInTheDocument();
});

it("creates an account above the balance without a record-money shortcut", async () => {
  openMoney("accounts");
  expect(screen.queryByRole("button", { name: "Record money" })).toBeNull();
  const add = screen.getByRole("button", { name: "New account" });
  expect(add.compareDocumentPosition(screen.getByText("On all accounts")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(add);
  expect(await screen.findByRole("dialog", { name: "Create account" })).toBeVisible();
});

it("archives an account, restores it and opens its operations", async () => {
  openMoney("accounts");
  fireEvent.click(await screen.findByRole("button", { name: /Bank/ }));
  fireEvent.click(screen.getByRole("button", { name: "Archive" }));
  await waitFor(() => expect(accountsApi.update).toHaveBeenCalledWith("bank", { isActive: false }));
  fireEvent.click(screen.getByRole("button", { name: "Archived" }));
  const old = () => screen.findByRole("button", { name: /Archived\s*USD/ });
  fireEvent.click(await old());
  fireEvent.click(screen.getByRole("button", { name: "Restore from archive" }));
  await waitFor(() => expect(accountsApi.update).toHaveBeenCalledWith("old", { isActive: true }));
  fireEvent.click(await old());
  fireEvent.click(screen.getByRole("button", { name: /^Account operations/ }));
  expect(await screen.findByRole("button", { name: "Remove filter: Archived" })).toBeVisible();
  expect(window.location.hash).toBe("#transactions");
});

it.each([["All", "Archived", /Bank/], ["Archived", "Mine", /Archived\s*USD/]])("hides the accounts of %s while %s are loading", async (from, to, row) => {
  openMoney("accounts");
  fireEvent.click(screen.getByRole("button", { name: from }));
  await screen.findByRole("button", { name: row });
  vi.mocked(accountsApi.listPage).mockReturnValueOnce(new Promise(() => {}));
  fireEvent.click(screen.getByRole("button", { name: to }));
  expect(screen.queryByRole("button", { name: row })).toBeNull();
  expect(screen.getByText("…")).toBeVisible();
});

it("keeps transfers of the previous page out of reach until the next ones come", async () => {
  const first = await transfersApi.listPage();
  vi.mocked(transfersApi.listPage).mockResolvedValueOnce({ ...first, pagination: { page: 1, pageSize: 10, totalItems: 11, totalPages: 2, hasNextPage: true, hasPreviousPage: false } } as never)
    .mockReturnValueOnce(new Promise(() => {}));
  openMoney("transfers");
  const row = await screen.findByRole("button", { name: /Archived → Bank/ });
  expect(row).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: /next/i }));
  await waitFor(() => expect(row).toBeDisabled());
  fireEvent.click(row);
  expect(screen.queryByRole("button", { name: "Delete transfer" })).toBeNull();
});

it("explains the result with the same month figures as Overview", async () => {
  openMoney("result");
  const how = await screen.findByRole("dialog", { name: "How the result is counted" });
  await waitFor(() => expect(how).toHaveTextContent("Result−50 $"));
  expect(how).toHaveTextContent("All expenses−150 $");
});

it("keeps all transfers reachable from operation filters", async () => {
  openMoney("transactions");
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  fireEvent.click(screen.getByRole("button", { name: "All transfers" }));
  expect(await screen.findByRole("dialog", { name: "Transfers between accounts" })).toBeVisible();
});

it("follows the category type chosen in the creation form", async () => {
  openMoney("categories");
  fireEvent.click(await screen.findByRole("button", { name: "Add" }));
  const dialog = await screen.findByRole("dialog", { name: "Create category" });
  fireEvent.change(dialog.querySelector('input[name="name"]')!, { target: { value: "Bonus" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Type" }));
  fireEvent.click(await screen.findByRole("option", { name: "Income" }));
  fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(transactionCategoriesApi.create).toHaveBeenLastCalledWith(expect.objectContaining({ name: "Bonus", type: "income" })));
  expect(await screen.findByRole("region", { name: "Income" })).toBeVisible();
});

it.each([["Income", "Income"], ["Expenses", "Expense"]])("shows the type of the open %s list in the creation form", async (tab, type) => {
  openMoney("categories");
  fireEvent.click(await screen.findByRole("button", { name: tab }));
  fireEvent.click(within(screen.getByRole("region", { name: tab })).getByRole("button", { name: "Add" }));
  const dialog = await screen.findByRole("dialog", { name: "Create category" });
  expect(within(dialog).getByRole("button", { name: "Type" })).toHaveTextContent(type);
});

/** What an investor holds: numbers only. */
const investor = () => { session.access = { isOwner: false, permissionKeys: ["finance.view"] }; };
const WRITES = /^(Add$|Create account|Edit|Archive$|Restore$|New transfer|Delete|Actions for)/;
const noWrites = () => expect(screen.queryAllByRole("button", { name: WRITES }).map(button => button.textContent)).toEqual([]);

it("shows an investor accounts, operations, categories and transfers without a single money action", async () => {
  investor();
  openMoney();
  fireEvent.click(await screen.findByText("Bank"));
  expect(screen.getByRole("button", { name: /^Account operations/ })).toBeInTheDocument();
  noWrites();
  fireEvent.click(screen.getByRole("button", { name: /^Account operations/ }));
  fireEvent.click(await screen.findByText("Manual income"));
  expect(screen.getByRole("dialog", { name: "Operation" })).toBeInTheDocument();
  noWrites();
});

it.each([["categories", "expense"], ["transfers", "Archived → Bank"]])("shows an investor no actions in %s", async (hash, row) => {
  investor();
  openMoney(hash);
  const line = (await screen.findAllByText(row))[0];
  noWrites();
  fireEvent.click(line);
  noWrites();
});

it("opens no recording window for an investor who follows a create link", () => {
  investor();
  openMoney();
  act(() => vi.mocked(useCreateRequest).mock.lastCall![1]("finance", null));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("shows an investor no actions on the classic page and keeps them for the owner", async () => {
  session.design = "classic";
  investor();
  openMoney();
  await screen.findByText("Manual income");
  expect(screen.queryByRole("button", { name: /Actions for|^Create|Edit transaction|View transaction details/ })).not.toBeInTheDocument();
  cleanup();
  session.access = { isOwner: true, permissionKeys: [] };
  openMoney();
  await screen.findByText("Manual income");
  expect(screen.getAllByRole("button", { name: /Actions for/ }).length).toBeGreaterThan(0);
  expect(screen.getAllByRole("button", { name: /^Create/ })).toHaveLength(4);
});
