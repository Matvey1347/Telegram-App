import { webcrypto } from "node:crypto";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render as baseRender, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FinanceImportModal } from "@consumer-finance/web/components/shared/finance-import-modal";
import {
  financeImportInstructions,
  financeImportTemplate,
} from "@consumer-finance/web/components/shared/finance-import-instructions";
import { FinanceFeedbackProvider } from "@consumer-finance/web/components/ui/finance-feedback";

const render = (ui: React.ReactElement, options?: Parameters<typeof baseRender>[1]) =>
  baseRender(ui, { wrapper: FinanceFeedbackProvider, ...options });

const pause = vi.hoisted(() => ({ FINANCE_REPLACEMENT_PAUSED: false }));
vi.mock("@consumer-finance/web/components/portability/finance-replacement-pause", () => pause);
const portability = vi.hoisted(() => ({ importData: vi.fn() }));
vi.mock("@consumer-finance/web/lib/api/consumer-finance-portability-api", () => ({
  CONSUMER_FINANCE_IMPORT_MAX_BYTES: 10 * 1024 * 1024,
  importConsumerFinanceData: portability.importData,
}));

const onClose = vi.fn();
function renderModal(locale: "en" | "uk" | "ru" = "ru") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <FinanceImportModal
        open
        botId="bot-1"
        locale={locale}
        onClose={onClose}
      />
    </QueryClientProvider>,
  );
  return { client, ...view };
}

function importFile(version = 1, mode = "ADD") {
  const contents = JSON.stringify({
    format: "telegram-system.consumer-finance",
    version,
    mode,
    data: {
      accounts: [{ ref: "cash", name: "Cash", type: "CASH", currency: "UAH" }],
    },
  });
  const file = new File([contents], "finance.json", {
    type: "application/json",
  });
  Object.defineProperty(file, "text", {
    value: vi.fn().mockResolvedValue(contents),
  });
  Object.defineProperty(file, "arrayBuffer", {
    value: vi.fn().mockResolvedValue(new TextEncoder().encode(contents).buffer),
  });
  return file;
}

describe("FinanceImportModal", () => {
  beforeEach(() => {
    vi.stubGlobal("crypto", webcrypto);
    sessionStorage.clear();
    pause.FINANCE_REPLACEMENT_PAUSED = false;
    portability.importData.mockReset();
    onClose.mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("explains the pause and keeps only the add mode available", () => {
    pause.FINANCE_REPLACEMENT_PAUSED = true;
    renderModal("ru");

    const replace = screen.getByRole("radio", { name: "Заменить всё" });
    expect(replace).toBeDisabled();
    fireEvent.click(replace);
    expect(
      screen.getByRole("radio", { name: "Сохранить и добавить" }),
    ).toBeChecked();
    expect(screen.getByText(/временно отключены/)).toBeVisible();
  });

  it("copies the complete localized format instruction with one click", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    renderModal("ru");

    fireEvent.click(
      screen.getByRole("button", { name: "Скопировать инструкцию" }),
    );

    await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
    const instruction = String(writeText.mock.calls[0]?.[0]);
    expect(instruction).toContain("ОБЩИЕ ПРАВИЛА");
    expect(instruction).toContain("regularPayments");
    expect(instruction).toContain("investmentValuations");
    expect(instruction).toContain('"mode": "ADD"');
    expect(instruction).toContain(
      "REIMBURSEMENT и PASS_THROUGH требуют type INCOME",
    );
    expect(instruction).toContain("никогда не создавай EXPENSE + PASS_THROUGH");
    expect(instruction).toContain("EXPENSE-категории");
    expect(instruction).toContain("regularPayments");
  });

  it.each(["en", "uk", "ru"] as const)(
    "documents valid purpose/type pairs in the %s instruction",
    (locale) => {
      const instruction = financeImportInstructions(locale);

      expect(instruction).toContain("REIMBURSEMENT");
      expect(instruction).toContain("PASS_THROUGH");
      expect(instruction).toContain("INCOME");
      expect(instruction).toContain("DEBT_REPAYMENT");
      expect(instruction).toContain("EXPENSE + PASS_THROUGH");
      expect(instruction).toContain('economicAmount "0"');
      expect(instruction).toContain("closedAt");
      expect(instruction).toContain("intervalCount");
      expect(instruction).toContain("90");
      expect(instruction).toContain("necessity");
    },
  );

  it("shows a populated example for every supported Finance section", () => {
    const example = JSON.parse(financeImportTemplate) as {
      data: Record<string, unknown[]>;
    };

    expect(Object.keys(example.data)).toEqual([
      "accounts",
      "categories",
      "transactions",
      "transfers",
      "limits",
      "reminders",
      "debts",
      "regularPayments",
      "savingsGoals",
      "savingsMovements",
      "investments",
      "investmentCashFlows",
      "investmentValuations",
    ]);
    expect(
      Object.values(example.data).every((section) => section.length > 0),
    ).toBe(true);
    expect(financeImportTemplate).toContain('"settlementTransactionRef"');
    expect(financeImportTemplate).toContain('"linkedTransferRef"');
    expect(financeImportTemplate).toContain('"correctsRef"');
  });

  it("streams localized progress, completes and invalidates Finance reads", async () => {
    portability.importData.mockImplementation(
      async (input?: { onProgress: (...args: unknown[]) => void }) => {
        input?.onProgress(
          {
            phase: "IMPORTING",
            section: "transactions",
            processed: 2,
            total: 2,
          },
          4,
          15,
        );
        return {
          importId: "import-1",
          duplicate: false,
          imported: 2,
          counts: { transactions: 2 },
          warnings: [],
        };
      },
    );
    const { client, container } = renderModal("ru");
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const input = container.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;

    fireEvent.change(input, { target: { files: [importFile()] } });
    await screen.findByText("finance.json");
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Начать импорт" }));

    expect(portability.importData).toHaveBeenCalledWith(
      expect.objectContaining({
        botId: "bot-1",
        file: expect.any(File),
        mode: "ADD",
      }),
    );
    expect(await screen.findByText(/Импортировано записей: 2/)).toBeVisible();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["consumer-finance", "bot-1"],
    });
  });

  it("requires destructive confirmation and imports in replace mode", async () => {
    portability.importData.mockResolvedValue({
      importId: "replacement",
      duplicate: false,
      imported: 1,
      counts: { accounts: 1 },
      warnings: [],
    });
    const { container } = renderModal("en");
    const input = container.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;

    fireEvent.change(input, { target: { files: [importFile()] } });
    await screen.findByText("finance.json");
    fireEvent.click(screen.getByRole("radio", { name: "Replace all" }));
    expect(screen.getByRole("button", { name: "Start import" })).toBeDisabled();
    expect(
      screen.getByText(
        /current Finance records will be replaced by this file/i,
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Start import" }));

    await waitFor(() =>
      expect(portability.importData).toHaveBeenCalledWith(
        expect.objectContaining({ mode: "REPLACE" }),
      ),
    );
  });

  it.each([
    ["en", "Start import", /unambiguous match for default categories and merchant mappings/i],
    ["uk", "Почати імпорт", /категорій за замовчуванням і прив'язок продавців/i],
    ["ru", "Начать импорт", /категорий по умолчанию и привязок продавцов/i],
  ] as const)("explains category preference conflicts in %s", async (locale, submit, message) => {
    portability.importData.mockRejectedValue(Object.assign(new Error("unmatched categories"), {
      code: "FINANCE_IMPORT_CATEGORY_PREFERENCES_UNMATCHED",
    }));
    const { container } = renderModal(locale);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [importFile()] } });
    await screen.findByText("finance.json");
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: submit }));
    expect(await screen.findByText(message)).toBeVisible();
  });

  it.each(["ADD", "REPLACE", "READ_ONLY"])(
    "uploads a v2 %s backup using the confirmed mode",
    async (documentMode) => {
      portability.importData.mockResolvedValue({
        importId: "restored",
        duplicate: false,
        imported: 1,
        counts: { accounts: 1 },
        warnings: [],
      });
      const { container } = renderModal("en");
      const input = container.querySelector('input[type="file"]')!;
      const file = importFile(2, documentMode);
      fireEvent.change(input, { target: { files: [file] } });

      await screen.findByText("finance.json");
      const mode = documentMode === "REPLACE" ? "ADD" : "REPLACE";
      if (mode === "REPLACE")
        fireEvent.click(screen.getByRole("radio", { name: "Replace all" }));
      const start = screen.getByRole("button", { name: "Start import" });
      expect(start).toBeDisabled();
      fireEvent.click(screen.getByRole("checkbox"));
      fireEvent.click(start);

      expect(await screen.findByText(/Imported records: 1/)).toBeVisible();
      expect(portability.importData).toHaveBeenCalledWith(
        expect.objectContaining({ file, mode }),
      );
    },
  );

  it("retries a replacement with the same command after losing the response and remounting", async () => {
    portability.importData
      .mockRejectedValueOnce(new Error("Response lost"))
      .mockResolvedValueOnce({ importId: "replacement", duplicate: true, imported: 1, counts: {}, warnings: [] });

    const submit = async () => {
      const modal = renderModal("en");
      const input = modal.container.querySelector('input[type="file"]')!;
      fireEvent.change(input, { target: { files: [importFile(2)] } });
      await screen.findByText("finance.json");
      fireEvent.click(screen.getByRole("radio", { name: "Replace all" }));
      fireEvent.click(screen.getByRole("checkbox"));
      fireEvent.click(screen.getByRole("button", { name: "Start import" }));
      return modal;
    };

    const first = await submit();
    expect(await screen.findByText(/Response lost/)).toBeVisible();
    expect(screen.getAllByText(/Response lost/)).toHaveLength(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("finance.json")).toBeVisible();
    const command = portability.importData.mock.calls[0][0].replacementCommand;
    expect(command).toMatch(/^[a-f0-9-]{36}:[a-f0-9]{64}$/);
    first.unmount();

    await submit();
    await waitFor(() => expect(portability.importData).toHaveBeenCalledTimes(2));
    expect(portability.importData.mock.calls[1][0].replacementCommand).toBe(command);
  });

  it.each([
    [1, "READ_ONLY"],
    [2, "UNKNOWN"],
    [3, "ADD"],
  ] as const)(
    "rejects a v%s file with unsupported mode or version (%s)",
    async (version, mode) => {
      const { container } = renderModal("en");
      const input = container.querySelector('input[type="file"]')!;
      fireEvent.change(input, { target: { files: [importFile(version, mode)] } });

      expect(await screen.findByRole("alert")).toBeVisible();
      expect(screen.getByRole("button", { name: "Start import" })).toBeDisabled();
      expect(portability.importData).not.toHaveBeenCalled();
    },
  );

  it("rejects a malformed file before making a network request", async () => {
    const { container } = renderModal("en");
    const input = container.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    const file = new File(["not-json"], "finance.json", {
      type: "application/json",
    });
    Object.defineProperty(file, "text", {
      value: vi.fn().mockResolvedValue("not-json"),
    });

    fireEvent.change(input, { target: { files: [file] } });

    expect(
      await screen.findByText(
        "Choose a valid JSON file in the documented format.",
      ),
    ).toBeVisible();
    expect(portability.importData).not.toHaveBeenCalled();
  });

  it("aborts an active import and clears the stale progress state", async () => {
    portability.importData.mockImplementation(
      (input?: {
        signal: AbortSignal;
        onProgress: (
          progress: {
            phase: "IMPORTING";
            section: "transactions";
            processed: number;
            total: number;
          },
          current: number,
          total: number,
        ) => void;
      }) =>
        new Promise((_resolve, reject) => {
          if (!input) return;
          const { signal, onProgress } = input;
          onProgress(
            {
              phase: "IMPORTING",
              section: "transactions",
              processed: 1,
              total: 2,
            },
            4,
            15,
          );
          signal.addEventListener("abort", () => {
            const error = new Error("cancelled");
            error.name = "AbortError";
            reject(error);
          });
        }),
    );
    const { container } = renderModal("en");
    const input = container.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;

    fireEvent.change(input, { target: { files: [importFile()] } });
    await screen.findByText("finance.json");
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Start import" }));
    expect(await screen.findByText("Adding data · Transactions")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Cancel import" }));

    await waitFor(() =>
      expect(
        screen.queryByText("Adding data · Transactions"),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("button", { name: "Start import" })).toBeEnabled();
  });
});
