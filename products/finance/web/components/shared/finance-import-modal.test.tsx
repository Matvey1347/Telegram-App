import { webcrypto } from "node:crypto";
import { AxiosError } from "axios";
import type { ConsumerFinanceImportRun } from "@telegram-system/shared";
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
const portability = vi.hoisted(() => ({
  startImport: vi.fn(),
  currentImport: vi.fn(),
  cancelImport: vi.fn(),
}));
vi.mock("@consumer-finance/web/lib/api/consumer-finance-portability-api", () => ({
  CONSUMER_FINANCE_IMPORT_MAX_BYTES: 10 * 1024 * 1024,
  consumerFinancePortabilityApi: portability,
}));

const onClose = vi.fn();
const onResume = vi.fn();

function run(change: Partial<ConsumerFinanceImportRun> = {}): ConsumerFinanceImportRun {
  return {
    id: "run-1",
    state: "RUNNING",
    mode: "ADD",
    fileName: "finance.json",
    progress: null,
    result: null,
    error: null,
    startedAt: "2026-12-29T10:00:00.000Z",
    finishedAt: null,
    ...change,
  };
}
const done = (imported: number, change: Partial<ConsumerFinanceImportRun> = {}) =>
  run({
    state: "SUCCEEDED",
    result: { importId: "import-1", duplicate: false, imported, counts: {}, warnings: [] },
    ...change,
  });
const running = run({
  progress: {
    item: { phase: "IMPORTING", section: "transactions", processed: 1, total: 2 },
    current: 4,
    total: 15,
  },
});
/** The server refused, or the connection broke when there is no status. */
const failure = (status?: number, data?: object) =>
  new AxiosError("failed", undefined, undefined, undefined, status ? ({ status, data } as never) : undefined);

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
        onResume={onResume}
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

async function submit(button = "Start import", file = importFile()) {
  fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } });
  await screen.findByText("finance.json");
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: button }));
  await waitFor(() => expect(portability.startImport).toHaveBeenCalled());
  return file;
}

describe("FinanceImportModal", () => {
  beforeEach(() => {
    vi.stubGlobal("crypto", webcrypto);
    sessionStorage.clear();
    pause.FINANCE_REPLACEMENT_PAUSED = false;
    localStorage.clear();
    portability.startImport.mockReset().mockResolvedValue(run());
    portability.currentImport.mockReset().mockResolvedValue(null);
    portability.cancelImport.mockReset().mockResolvedValue(undefined);
    onClose.mockReset();
    onResume.mockReset();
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

  it("shows localized progress, completes and invalidates Finance reads", async () => {
    portability.currentImport
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(running)
      .mockResolvedValue(done(2));
    const { client } = renderModal("ru");
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const file = await submit("Начать импорт");

    expect(portability.startImport).toHaveBeenCalledWith({ botId: "bot-1", file, mode: "ADD" });
    expect(await screen.findByText("27%")).toBeVisible();
    expect(await screen.findByText(/Импортировано записей: 2/, undefined, { timeout: 3000 })).toBeVisible();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(localStorage).toHaveLength(0);
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["consumer-finance", "bot-1"],
    });
  });

  it("requires destructive confirmation and imports in replace mode", async () => {
    portability.startImport.mockResolvedValue(done(1));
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
      expect(portability.startImport).toHaveBeenCalledWith(
        expect.objectContaining({ mode: "REPLACE" }),
      ),
    );
  });

  it.each([
    ["en", "Start import", /unambiguous match for default categories and merchant mappings/i],
    ["uk", "Почати імпорт", /категорій за замовчуванням і прив'язок продавців/i],
    ["ru", "Начать импорт", /категорий по умолчанию и привязок продавцов/i],
  ] as const)("explains category preference conflicts in %s", async (locale, submit, message) => {
    portability.startImport.mockResolvedValue(
      run({
        state: "FAILED",
        error: { code: "FINANCE_IMPORT_CATEGORY_PREFERENCES_UNMATCHED", message: "unmatched categories" },
      }),
    );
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
      portability.startImport.mockResolvedValue(done(1));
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
      expect(portability.startImport).toHaveBeenCalledWith(
        expect.objectContaining({ file, mode }),
      );
    },
  );

  it("retries a replacement with the same command after losing the response and remounting", async () => {
    portability.startImport
      .mockRejectedValueOnce(failure())
      .mockResolvedValueOnce(done(1, { mode: "REPLACE" }));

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
    expect(await screen.findByText(/result of the last import is in the history/)).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("finance.json")).toBeVisible();
    const command = portability.startImport.mock.calls[0][0].replacementCommand;
    expect(command).toMatch(/^[a-f0-9-]{36}:[a-f0-9]{64}$/);
    first.unmount();

    await submit();
    await waitFor(() => expect(portability.startImport).toHaveBeenCalledTimes(2));
    expect(portability.startImport.mock.calls[1][0].replacementCommand).toBe(command);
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
      expect(portability.startImport).not.toHaveBeenCalled();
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
    expect(portability.startImport).not.toHaveBeenCalled();
  });

  it("asks the server to stop and keeps the file for another try", async () => {
    portability.currentImport.mockResolvedValueOnce(null).mockResolvedValueOnce(running);
    renderModal("en");
    await submit();
    expect(await screen.findByText("Adding data · Transactions")).toBeVisible();

    portability.currentImport.mockResolvedValue(run({ state: "CANCELLED" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel import" }));
    expect(portability.cancelImport).toHaveBeenCalledWith("bot-1", "run-1");
    await waitFor(
      () => expect(screen.getByRole("button", { name: "Start import" })).toBeEnabled(),
      { timeout: 3000 },
    );
    expect(screen.queryByText("Adding data · Transactions")).not.toBeInTheDocument();
  });

  it("stops the import cancelled before the answer, also after leaving", async () => {
    let answer!: (value: ConsumerFinanceImportRun) => void;
    portability.startImport.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const { unmount } = renderModal("en");
    await submit();
    fireEvent.click(screen.getByRole("button", { name: "Cancel import" }));
    unmount();
    answer(run());
    await waitFor(() => expect(portability.cancelImport).toHaveBeenCalledWith("bot-1", "run-1"));
    expect(localStorage).toHaveLength(0);
  });

  it("leaves the import alone when the window or the page closes", async () => {
    portability.currentImport.mockResolvedValueOnce(null).mockResolvedValue(running);
    const { unmount } = renderModal("en");
    await submit();
    await screen.findByText("27%");
    fireEvent.click(screen.getByRole("button", { name: "Close importer" }));
    expect(onClose).toHaveBeenCalledOnce();
    unmount();
    expect(portability.cancelImport).not.toHaveBeenCalled();
  });

  it("opens again with the progress of an import that is still running", async () => {
    portability.currentImport.mockResolvedValue(running);
    renderModal("en");
    expect(await screen.findByText("27%")).toBeVisible();
    expect(screen.getByText("finance.json")).toBeVisible();
    expect(onResume).toHaveBeenCalledOnce();
    expect(portability.startImport).not.toHaveBeenCalled();
  });

  it("tells once how an import ended while the page was closed", async () => {
    localStorage.setItem("finance-import-run:bot-1", "run-1");
    portability.currentImport.mockResolvedValue(done(7));
    const first = renderModal("en");
    expect(await screen.findByText(/Imported records: 7/)).toBeVisible();
    expect(onResume).not.toHaveBeenCalled();
    first.unmount();

    renderModal("en");
    await waitFor(() => expect(portability.currentImport).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/Imported records: 7/)).not.toBeInTheDocument();
  });

  it("points to the history when the server no longer knows the import", async () => {
    localStorage.setItem("finance-import-run:bot-1", "run-1");
    renderModal("en");
    expect(await screen.findByText(/result of the last import is in the history/)).toBeVisible();
  });

  it("takes over the running import when the answer to the start is lost", async () => {
    portability.startImport.mockRejectedValue(failure(502));
    portability.currentImport
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(run())
      .mockResolvedValue(done(3));
    renderModal("en");
    await submit();
    expect(await screen.findByText(/Imported records: 3/)).toBeVisible();
    expect(portability.startImport).toHaveBeenCalledOnce();
  });

  it("does not show an import of another file as this one", async () => {
    portability.startImport.mockRejectedValue(
      failure(409, { code: "FINANCE_IMPORT_ALREADY_RUNNING", message: "busy" }),
    );
    portability.currentImport
      .mockResolvedValueOnce(null)
      .mockResolvedValue(run({ fileName: "other.json" }));
    renderModal("en");
    await submit();
    expect(await screen.findByText(/Another import is still running/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Start import" })).toBeEnabled();
  });

  it("goes on reading after a short break of the connection", async () => {
    portability.currentImport
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(failure())
      .mockResolvedValue(done(5));
    renderModal("en");
    await submit();
    expect(await screen.findByText(/Imported records: 5/, undefined, { timeout: 3000 })).toBeVisible();
  });
});
