import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConsumerFinanceAccount } from "@telegram-system/shared";
import { consumerFinanceKeys } from "@consumer-finance/web/lib/query/consumer-finance-query-keys";
import {
  FinanceAccountEditor,
  FinanceAccountEditorScreen,
} from "@consumer-finance/web/components/accounts/finance-account-editor";

const api = vi.hoisted(() => ({
  accounts: vi.fn(),
  createAccount: vi.fn(),
  updateAccount: vi.fn(),
}));
vi.mock("@consumer-finance/web/lib/api/consumer-finance-ledger-api", () => ({
  consumerFinanceLedgerApi: api,
}));

const account: ConsumerFinanceAccount = {
  id: "account-1",
  name: "Daily card",
  iconPresentation: { type: "unicode", value: "💳" },
  type: "CARD",
  currency: "USD",
  openingBalance: "10",
  balance: "10",
  defaultCurrency: "USD",
};

function renderEditor(props: {
  account?: ConsumerFinanceAccount;
  creating: boolean;
}, seedAccounts = true) {
  const client = new QueryClient();
  if (seedAccounts) {
    client.setQueryData(consumerFinanceKeys.accounts("bot"), [account]);
  }
  const onBack = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <FinanceAccountEditor
        botId="bot"
        defaultCurrency="USD"
        locale="en"
        account={props.account}
        creating={props.creating}
        onBack={onBack}
      />
    </QueryClientProvider>,
  );
  return { client, onBack };
}

function renderEditorScreen(accountId: string) {
  const onBack = vi.fn();
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <FinanceAccountEditorScreen
        botId="bot"
        defaultCurrency="USD"
        locale="en"
        accountId={accountId}
        onBack={onBack}
      />
    </QueryClientProvider>,
  );
  return { onBack };
}

beforeEach(() => vi.clearAllMocks());

describe("FinanceAccountEditor", () => {
  it("explains a temporary import conflict and preserves the account draft", async () => {
    api.updateAccount.mockRejectedValue({ isAxiosError: true, response: { status: 409, data: { code: "FINANCE_IMPORT_IN_PROGRESS" } } });
    renderEditor({ creating: false, account });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Import is in progress. Please try again in a minute.")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Daily card")).toBeInTheDocument();
  });
  it("resolves an existing deep link from the accounts collection only", async () => {
    api.accounts.mockResolvedValue([account]);

    renderEditorScreen("account-1");

    expect(await screen.findByDisplayValue("Daily card")).toBeInTheDocument();
    expect(api.accounts).toHaveBeenCalledOnce();
  });

  it("keeps a missing deep-linked account recoverable", async () => {
    api.accounts.mockResolvedValue([]);
    const { onBack } = renderEditorScreen("missing");

    fireEvent.click(await screen.findByRole("button", { name: "Accounts" }));
    expect(onBack).toHaveBeenCalledOnce();
  });

  it("does not fetch the accounts collection for create mode", async () => {
    renderEditorScreen("create");

    expect(await screen.findByText("Add account")).toBeInTheDocument();
    expect(api.accounts).not.toHaveBeenCalled();
  });

  it("creates with the existing backend contract and patches the list cache", async () => {
    api.createAccount.mockResolvedValue(account);
    const { client, onBack } = renderEditor({ creating: true });
    const invalidate = vi.spyOn(client, "invalidateQueries");

    fireEvent.change(screen.getAllByRole("textbox")[0], {
      target: { value: "Daily card" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(api.createAccount).toHaveBeenCalledOnce());
    expect(api.createAccount).toHaveBeenCalledWith("bot", {
      name: "Daily card",
      emoji: "💳",
      type: "CARD",
      currency: "USD",
      openingBalance: "0",
    });
    expect(
      client.getQueryData<ConsumerFinanceAccount[]>(
        consumerFinanceKeys.accounts("bot"),
      ),
    ).toEqual([account]);
    expect(invalidate).not.toHaveBeenCalledWith({
      queryKey: consumerFinanceKeys.transactionLists("bot"),
    });
    expect(invalidate).not.toHaveBeenCalledWith({
      queryKey: consumerFinanceKeys.transferLists("bot"),
    });
    expect(onBack).toHaveBeenCalledOnce();
  });

  it.each([
    ["12,5", "12.5"],
    ["-12,500000000000000001", "-12.500000000000000001"],
    ["", undefined],
  ])("validates and saves opening balance %j", async (input, expected) => {
    api.createAccount.mockResolvedValue(account);
    renderEditor({ creating: true });
    const [name, balance] = screen.getAllByRole("textbox");
    const save = screen.getByRole("button", { name: "Save" });

    fireEvent.change(name, { target: { value: "Daily card" } });
    for (const invalid of ["12.", "1e3"]) {
      fireEvent.change(balance, { target: { value: invalid } });
      expect(save).toBeDisabled();
      fireEvent.click(save);
    }
    expect(api.createAccount).not.toHaveBeenCalled();

    fireEvent.change(balance, { target: { value: input } });
    fireEvent.click(save);
    await waitFor(() =>
      expect(api.createAccount).toHaveBeenCalledWith(
        "bot",
        expect.objectContaining({ openingBalance: expected }),
      ),
    );
  });

  it("does not turn a direct-create cache miss into a partial account list", async () => {
    api.createAccount.mockResolvedValue(account);
    const { client } = renderEditor({ creating: true }, false);

    fireEvent.change(screen.getAllByRole("textbox")[0], {
      target: { value: "Daily card" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(api.createAccount).toHaveBeenCalledOnce());
    expect(
      client.getQueryData(consumerFinanceKeys.accounts("bot")),
    ).toBeUndefined();
  });

  it("preserves a hydrated image icon when only name/type are updated", async () => {
    const imageAccount: ConsumerFinanceAccount = {
      ...account,
      iconPresentation: {
        type: "image",
        id: "icon-1",
        url: "https://example.test/icon.png",
      },
    };
    api.updateAccount.mockResolvedValue({ ...imageAccount, name: "Primary" });
    renderEditor({ account: imageAccount, creating: false });

    expect(screen.getByDisplayValue("USD")).toBeInTheDocument();

    fireEvent.change(screen.getByDisplayValue("Daily card"), {
      target: { value: "Primary" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(api.updateAccount).toHaveBeenCalledOnce());
    expect(api.updateAccount).toHaveBeenCalledWith("bot", "account-1", {
      name: "Primary",
      type: "CARD",
      currency: "USD",
    });
  });

  it("returns without mutating when Back is used", () => {
    const { onBack } = renderEditor({ account, creating: false });

    fireEvent.click(screen.getByRole("button", { name: "Accounts" }));

    expect(onBack).toHaveBeenCalledOnce();
    expect(api.updateAccount).not.toHaveBeenCalled();
  });
});
