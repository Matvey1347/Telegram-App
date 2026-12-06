import { StrictMode, type ComponentProps } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  TelegramAdSale,
  TelegramAdSalePayment,
  TelegramAdSaleLocalEditReceiptRequest,
  TelegramAdSaleLocalEditReceipt,
} from "@telegram-system/shared";
import { setAccessToken, clearAccessToken } from "@/lib/features/identity/auth";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import { accountKeys } from "@/lib/query-keys";
import * as apiClient from "@/lib/http/api-client";
import { AdSalesSaleDetailsDialog } from "./ad-sales-sale-details-dialog";
import type { SaleDetailsModal } from "./ad-sales-sale-details-modal";
import {
  exactDecimal,
  localEditInput,
  localEditBaseline,
  type LocalPaymentDraft,
} from "./ad-sales-local-edit-input";
import { assertFreshLocalEdit, assertLocalEditReceipt } from "./ad-sales-local-edit-result";
import { compareAndStoreLocalEdit, readLocalEdit } from "./ad-sales-local-edit-command";
import { useAdSalesLocalEdit } from "./use-ad-sales-local-edit";
import { assertSalePlacementEditReady } from "./ad-sales-placement-edit-command";

const mock = vi.hoisted(() => ({
  scope: { actorId: "actor-a", workspaceId: "workspace-a" },
  post: vi.fn(),
  get: vi.fn(),
  sale: vi.fn(),
  settings: vi.fn(),
  legacy: vi.fn(),
  start: vi.fn(),
}));
vi.mock("@/hooks/use-active-api-request-scope", () => ({
  useActiveApiRequestScope: () => mock.scope,
  apiRequestScopeKey: (w: string, a: string) => JSON.stringify([w, a]),
}));
vi.mock("@/lib/api", async (importOriginal) => {
  const api = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...api,
    telegramAdSalesApi: {
      ...api.telegramAdSalesApi,
      editLocalSaleWithReceipt: mock.post,
      getLocalEditReceipt: mock.get,
      getSale: mock.sale,
      getWorkspaceSettings: mock.settings,
      saveSaleWorkflow: mock.legacy,
    },
  };
});
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ startOperation: mock.start, pushToast: vi.fn() }),
}));
vi.mock("@/components/features/workspace/member-select", () => ({ MemberSelect: () => null }));
vi.mock("@/components/icons/icon-avatar", () => ({ IconAvatar: () => null }));
vi.mock("./ad-sale-placement-bot-actions", () => ({ AdSalePlacementBotActions: () => null }));
const at = "2026-11-30T12:00:00.000Z",
  later = "2026-11-30T12:01:00.000Z";
type Draft = Parameters<ComponentProps<typeof SaleDetailsModal>["onSave"]>[1];
function fixture(count = 1) {
  const payment = (i: number): TelegramAdSalePayment => ({
    id: `payment-${i}`,
    workspaceId: mock.scope.workspaceId,
    telegramAdSaleId: "sale",
    accountId: "account",
    transactionId: `transaction-${i}`,
    amount: "100.0000000000000000001",
    currency: "UAH",
    amountInPrimaryCurrency: "100.0000000000000000001",
    exchangeRateToPrimary: "1",
    paidAt: at,
    notes: "Previous note",
    status: "ACTIVE",
    createdAt: at,
    updatedAt: at,
    allocations: [
      {
        id: `allocation-${i}`,
        workspaceId: mock.scope.workspaceId,
        telegramAdSalePaymentId: `payment-${i}`,
        telegramAdSalePlacementId: "placement",
        amount: "100.0000000000000000001",
        currency: "UAH",
        amountInPrimaryCurrency: "100.0000000000000000001",
        createdAt: at,
      },
    ],
  });
  const sale = {
    id: "sale",
    workspaceId: mock.scope.workspaceId,
    advertiserId: null,
    advertiserName: "Synthetic buyer",
    advertiserTelegram: null,
    advertiserContact: null,
    title: null,
    origin: "DIRECT",
    returnType: "UNSPECIFIED",
    returnComment: null,
    assignedMemberId: null,
    sellerMemberId: null,
    status: "RESERVED",
    settlementCurrency: "UAH",
    totalAgreedAmount: "200",
    totalPaidAmount: "100",
    updatedAt: at,
    placements: [
      {
        id: "placement",
        workspaceId: mock.scope.workspaceId,
        telegramAdSaleId: "sale",
        telegramChannelId: "channel",
        telegramAdProductId: "format",
        topDurationMinutesSnapshot: 120,
        feedDurationHoursSnapshot: 48,
        deleteAfterHoursSnapshot: 48,
        isPermanentSnapshot: false,
        scheduledAt: "2028-12-12T16:00:00.000Z",
        timezone: "Europe/Warsaw",
        agreedPrice: "200",
        recommendedPrice: "200",
        minimumPrice: "100",
        currency: "UAH",
        status: "SCHEDULED",
        manualPriceReason: null,
        updatedAt: at,
        managedPostId: null,
        managedPost: null,
      },
    ],
    payments: Array.from({ length: count }, (_, i) => payment(i)),
  } as unknown as TelegramAdSale;
  const raw: LocalPaymentDraft[] = sale.payments!.map((p) => ({
    id: p.id,
    accountId: p.accountId,
    amount: p.amount,
    currency: p.currency,
    effectiveCurrency: p.currency,
    paidAt: p.paidAt,
    notes: "Updated note",
    allocations: p.allocations.map((a) => ({
      placementId: a.telegramAdSalePlacementId,
      amount: a.amount,
    })),
  }));
  const draft: Draft = {
    origin: "DIRECT",
    sellerMemberId: null,
    buyerContact: "",
    returnType: "UNSPECIFIED",
    returnComment: null,
    advertiserId: null,
    placements: [],
    localPaymentDrafts: raw,
    payments: raw.map((p) => ({
      id: p.id,
      expectedUpdatedAt: at,
      accountId: p.accountId,
      amount: Number(p.amount),
      currency: p.currency,
      paidAt: p.paidAt!,
      notes: p.notes,
      allocations: p.allocations.map((a) => ({
        placementId: a.placementId,
        amount: Number(a.amount),
      })),
    })),
  };
  return { sale, draft };
}
function receipt(command: TelegramAdSaleLocalEditReceiptRequest): TelegramAdSaleLocalEditReceipt {
  return {
    id: "receipt",
    saleId: "sale",
    clientCommandId: command.clientCommandId,
    status: "SUCCESS",
    acceptedAt: later,
    expectedSaleUpdatedAt: at,
    resultSaleUpdatedAt: later,
    metadataApplied: Boolean(command.metadata),
    payments: command.paymentNotes.map((p) => ({
      paymentId: p.paymentId,
      expectedUpdatedAt: p.expectedUpdatedAt,
      resultUpdatedAt: later,
    })),
  };
}
function command() {
  const { sale, draft } = fixture();
  return {
    clientCommandId: crypto.randomUUID(),
    ...localEditInput(sale, draft, { returnComment: "Synthetic" })!(),
  };
}
function fresh(sale: TelegramAdSale, cmd: TelegramAdSaleLocalEditReceiptRequest) {
  return {
    ...sale,
    ...cmd.metadata?.changes,
    updatedAt: later,
    payments: sale.payments!.map((p) => {
      const n = cmd.paymentNotes.find((r) => r.paymentId === p.id);
      return n ? { ...p, notes: n.notes, updatedAt: later } : p;
    }),
  };
}
function setScope(actorId = "actor-a", workspaceId = "workspace-a") {
  mock.scope = { actorId, workspaceId };
  localStorage.setItem("selected-workspace-id", workspaceId);
  setAccessToken(`test.${btoa(JSON.stringify({ sub: actorId }))}.test`);
}
function httpError(status: number) {
  const error = new AxiosError("Fixture error");
  error.response = { status } as NonNullable<AxiosError["response"]>;
  return error;
}
beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  setScope();
  mock.settings.mockResolvedValue({ localEditReceiptEnabled: true });
  mock.start.mockReturnValue({ update: vi.fn(), succeed: vi.fn(), fail: vi.fn() });
});
afterEach(() => {
  cleanup();
  clearAccessToken();
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});
function hook(sale = fixture().sale, scope = mock.scope) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mock.sale.mockResolvedValue(sale);
  return {
    ...renderHook(() => useAdSalesLocalEdit(scope, sale.id, client, true), { wrapper: StrictMode }),
    client,
  };
}
function dialog(sale: TelegramAdSale) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mock.sale.mockResolvedValue(sale);
  const view = render(
    <QueryClientProvider client={client}>
      <AdSalesSaleDetailsDialog
        selectedSaleId={sale.id}
        selectedSale={sale}
        setSelectedSaleId={vi.fn()}
        accounts={[{ id: "account", name: "Cash", currency: "UAH", isActive: true } as never]}
        channels={[{ id: "channel", title: "Synthetic channel" } as never]}
        productsByChannelId={{}}
        settings={undefined}
        rates={undefined}
        queryClient={client}
        setPostEditorPlacement={vi.fn()}
        setPostTitle={vi.fn()}
        setPostText={vi.fn()}
        setPostImages={vi.fn()}
        refreshSaleAfterMutation={vi.fn().mockResolvedValue(undefined)}
      />
    </QueryClientProvider>,
  );
  return { ...view, client };
}

describe("exact local edit admission subset", () => {
  it("keeps the exact pre-edit decimal baseline, all allocation evidence and only notes/metadata", () => {
    const { sale, draft } = fixture();
    const input = localEditInput(sale, draft, { returnComment: "Synthetic" })!();
    expect(input).toEqual({
      expectedSaleUpdatedAt: at,
      metadata: {
        expected: { returnType: "UNSPECIFIED", returnComment: null, origin: "DIRECT" },
        changes: { returnComment: "Synthetic" },
      },
      paymentNotes: [
        {
          paymentId: "payment-0",
          expectedUpdatedAt: at,
          expected: {
            accountId: "account",
            transactionId: "transaction-0",
            amount: "100.0000000000000000001",
            currency: "UAH",
            amountInPrimaryCurrency: "100.0000000000000000001",
            exchangeRateToPrimary: "1",
            paidAt: at,
            notes: "Previous note",
            allocations: [
              {
                placementId: "placement",
                amount: "100.0000000000000000001",
                currency: "UAH",
                amountInPrimaryCurrency: "100.0000000000000000001",
              },
            ],
          },
          notes: "Updated note",
        },
      ],
    });
    expect(exactDecimal("00100.0000")).toBe("100");
    expect(exactDecimal("1e-30")).toBe("0.000000000000000000000000000001");
    expect(exactDecimal("100.0000000000000000001")).not.toBe(
      exactDecimal("100.0000000000000000002"),
    );
  });
  it("keeps monetary/placement/other metadata mixes legacy even if JS numbers round equally", () => {
    const { sale, draft } = fixture();
    for (const patch of [
      { amount: "100.0000000000000000002" },
      { accountId: "other" },
      { currency: "USD" },
      { effectiveCurrency: "USD" },
      { paidAt: later },
      { allocations: [{ placementId: "placement", amount: "100.0000000000000000002" }] },
    ]) {
      const raw = draft.localPaymentDrafts!;
      expect(
        localEditInput(
          sale,
          { ...draft, localPaymentDrafts: [{ ...raw[0], ...patch }] },
          { returnComment: "Synthetic" },
        ),
      ).toBeNull();
    }
    expect(localEditInput(sale, draft, { sellerMemberId: "member" })).toBeNull();
    expect(
      localEditInput(sale, { ...draft, placements: [{} as Draft["placements"][number]] }, {}),
    ).toBeNull();
  });
  it("fails closed on missing, duplicate or stale baseline, and bounds note changes at 20", () => {
    const { sale, draft } = fixture();
    const duplicate = {
      ...draft,
      localPaymentDrafts: [
        {
          ...draft.localPaymentDrafts![0],
          allocations: [
            ...draft.localPaymentDrafts![0].allocations,
            ...draft.localPaymentDrafts![0].allocations,
          ],
        },
      ],
    };
    expect(() => localEditInput(sale, duplicate, {})!()).toThrow(/Reload/);
    expect(() => localEditInput(sale, { ...draft, localPaymentDrafts: undefined }, {})!()).toThrow(
      /Reload/,
    );
    expect(() =>
      localEditInput(
        sale,
        { ...draft, payments: [{ ...draft.payments[0], expectedUpdatedAt: later }] },
        {},
      )!(),
    ).toThrow(/Reload/);
    const twenty = fixture(20),
      over = fixture(21);
    expect(localEditInput(twenty.sale, twenty.draft, {})!().paymentNotes).toHaveLength(20);
    expect(() => localEditInput(over.sale, over.draft, {})!()).toThrow(/20 payment notes/);
  });
  it("does not accept a receipt or refreshed sale with a wrong revision, note or financial baseline", () => {
    const { sale } = fixture(),
      cmd = command(),
      proof = receipt(cmd);
    expect(() => assertLocalEditReceipt(proof, sale.id, cmd)).not.toThrow();
    expect(() => assertLocalEditReceipt({ ...proof, payments: [] }, sale.id, cmd)).toThrow();
    expect(() => assertFreshLocalEdit(sale, proof, cmd)).toThrow();
    const saved = fresh(sale, cmd);
    expect(() => assertFreshLocalEdit(saved, proof, cmd)).not.toThrow();
    expect(() =>
      assertFreshLocalEdit(
        { ...saved, payments: [{ ...saved.payments[0], notes: "Other" }] },
        proof,
        cmd,
      ),
    ).toThrow();
    expect(() =>
      assertFreshLocalEdit(
        { ...saved, payments: [{ ...saved.payments[0], amount: "101" }] },
        proof,
        cmd,
      ),
    ).toThrow();
    expect(localEditBaseline(sale, cmd)).toBe("same");
    expect(
      localEditBaseline({ ...sale, payments: [{ ...sale.payments![0], amount: "101" }] }, cmd),
    ).toBe("unknown");
  });
});

describe("durable local edit receipt", () => {
  it("uses saved-deal notes and return comment, persists before POST, recovers lost 503 after reopen and refreshes only correct scope", async () => {
    const { sale } = fixture();
    let cmd!: TelegramAdSaleLocalEditReceiptRequest;
    mock.post.mockImplementation(async (scope, id, payload) => {
      cmd = payload;
      expect(readLocalEdit(scope, id)).toEqual(payload);
      throw httpError(503);
    });
    mock.get.mockRejectedValueOnce(httpError(503));
    const first = dialog(sale),
      user = userEvent.setup();
    await user.type(await screen.findByLabelText("Комментарий об отдаче"), "Synthetic");
    await user.click(screen.getByRole("button", { name: "Edit transaction" }));
    const notes = screen.getByLabelText("Notes");
    await user.clear(notes);
    await user.type(notes, "Updated note");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText(/deal note edit outcome is unverified/);
    expect(cmd.metadata?.changes).toEqual({ returnComment: "Synthetic" });
    expect(cmd.paymentNotes).toHaveLength(1);
    expect(cmd.paymentNotes[0].expected.amount).toBe("100.0000000000000000001");
    expect(mock.legacy).not.toHaveBeenCalled();
    expect(() => assertSalePlacementEditReady(mock.scope, sale.id)).toThrow(/pending deal note/);
    first.unmount();
    mock.get.mockResolvedValue(receipt(cmd));
    const saved = fresh(sale, cmd),
      freshReads = vi.spyOn(apiClient, "withFreshApiReads");
    const reopened = dialog(saved),
      invalidate = vi.spyOn(reopened.client, "invalidateQueries");
    await screen.findByText("The latest deal is loaded.");
    expect(mock.post).toHaveBeenCalledOnce();
    expect(mock.get).toHaveBeenLastCalledWith(
      mock.scope,
      sale.id,
      cmd.clientCommandId,
      expect.any(AbortSignal),
    );
    expect(freshReads).toHaveBeenCalledOnce();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: accountKeys.transactions() });
    expect(reopened.client.getQueryData(telegramAdSalesKeys.detail(sale.id))).toEqual(saved);
    await user.click(screen.getByRole("button", { name: "Acknowledge notes and return to deal" }));
    expect(readLocalEdit(mock.scope, sale.id)).toBeNull();
  });
  it("uses legacy save unchanged when flag off, no client evidence on wire", async () => {
    const { sale } = fixture();
    mock.settings.mockResolvedValue({});
    mock.legacy.mockResolvedValue({ ...sale, returnComment: "Synthetic" });
    dialog(sale);
    await userEvent.type(await screen.findByLabelText("Комментарий об отдаче"), "Synthetic");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(mock.legacy).toHaveBeenCalledOnce());
    expect(mock.legacy.mock.calls[0][1]).toEqual({
      sale: { returnComment: "Synthetic" },
      placements: [],
      payments: [],
    });
    expect(mock.post).not.toHaveBeenCalled();
  });
  it("requires an exact 404 plus fresh unchanged baseline, and retries only the same UUID explicitly", async () => {
    const cmd = command(),
      { sale } = fixture();
    compareAndStoreLocalEdit(mock.scope, sale.id, null, cmd);
    mock.get.mockRejectedValue(httpError(404));
    mock.post.mockResolvedValue(receipt(cmd));
    const view = hook(sale);
    await waitFor(() => expect(view.result.current.state.kind).toBe("missing"));
    expect(mock.post).not.toHaveBeenCalled();
    mock.sale.mockResolvedValueOnce(sale).mockResolvedValue(fresh(sale, cmd));
    await act(async () => view.result.current.retry());
    await waitFor(() =>
      expect(view.result.current.state).toMatchObject({ kind: "accepted", refreshed: true }),
    );
    expect(mock.post).toHaveBeenCalledExactlyOnceWith(mock.scope, sale.id, cmd);
    expect(mock.get).toHaveBeenCalledTimes(2);
  });
  it("requires two exact 404s plus a newer baseline before dismissal; no automatic POST", async () => {
    const cmd = command(),
      { sale } = fixture();
    compareAndStoreLocalEdit(mock.scope, sale.id, null, cmd);
    mock.get.mockRejectedValue(httpError(404));
    const view = hook({ ...sale, updatedAt: later });
    await waitFor(() => expect(view.result.current.state.kind).toBe("obsolete"));
    expect(mock.get).toHaveBeenCalledTimes(2);
    expect(mock.post).not.toHaveBeenCalled();
    await act(() => view.result.current.finish());
    expect(readLocalEdit(mock.scope, sale.id)).toBeNull();
  });
  it("does not show old actor's late response or issue further reads", async () => {
    const cmd = command(),
      { sale } = fixture(),
      oldScope = { ...mock.scope };
    compareAndStoreLocalEdit(oldScope, sale.id, null, cmd);
    let done!: (v: TelegramAdSaleLocalEditReceipt) => void;
    mock.get.mockImplementation(
      () =>
        new Promise((resolve) => {
          done = resolve;
        }),
    );
    const old = hook(sale, oldScope);
    await waitFor(() => expect(mock.get).toHaveBeenCalledOnce());
    old.unmount();
    setScope("actor-b");
    const next = hook(sale);
    await act(async () => done(receipt(cmd)));
    expect(next.result.current.pending).toBeNull();
    expect(mock.sale).not.toHaveBeenCalled();
    expect(readLocalEdit(oldScope, sale.id)).toEqual(cmd);
  });
  it("fails closed on storage failure without sending a POST", async () => {
    const view = hook(),
      cmd = command();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("Storage full");
    });
    await act(async () => {
      await expect(
        view.result.current.submitIfEnabled(() => ({
          expectedSaleUpdatedAt: cmd.expectedSaleUpdatedAt,
          metadata: cmd.metadata,
          paymentNotes: cmd.paymentNotes,
        })),
      ).rejects.toThrow("Storage full");
    });
    expect(mock.post).not.toHaveBeenCalled();
  });
  it("recovers without admission flag, makes no idle polls, and retains unproven results", async () => {
    const cmd = command(),
      { sale } = fixture();
    compareAndStoreLocalEdit(mock.scope, sale.id, null, cmd);
    mock.settings.mockResolvedValue({});
    mock.get.mockResolvedValue(receipt(cmd));
    vi.useFakeTimers();
    try {
      const view = hook(sale);
      await act(async () => {});
      expect(view.result.current.state).toMatchObject({ kind: "accepted", refreshed: false });
      expect(mock.post).not.toHaveBeenCalled();
      expect(mock.settings).not.toHaveBeenCalled();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(120_000);
      });
      expect(mock.get).toHaveBeenCalledOnce();
      expect(mock.sale).toHaveBeenCalledOnce();
      await act(() => view.result.current.finish());
      expect(readLocalEdit(mock.scope, sale.id)).toEqual(cmd);
      mock.sale.mockResolvedValue(fresh(sale, cmd));
      await act(async () => view.result.current.refresh());
      expect(view.result.current.state).toMatchObject({ kind: "accepted", refreshed: true });
      expect(mock.get).toHaveBeenCalledOnce();
      await act(() => view.result.current.finish());
      expect(readLocalEdit(mock.scope, sale.id)).toBeNull();
      view.unmount();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(120_000);
      });
      expect(mock.get).toHaveBeenCalledOnce();
      expect(mock.post).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
