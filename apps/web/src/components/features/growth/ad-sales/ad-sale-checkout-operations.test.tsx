import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import type { TelegramAdSaleCheckoutOperation } from "@telegram-system/shared";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accountKeys, telegramPublicationScheduleKeys } from "@/lib/query-keys";
import { AdSalesCheckoutDialogs } from "./ad-sales-checkout-dialogs";
import type { AdSaleModalProps } from "./ad-sale-modal-types";
import { useAdSaleCheckoutStatus } from "./use-ad-sale-checkout-status";

const fixtures = vi.hoisted(() => ({
  scope: { workspaceId: "workspace-1", actorId: "actor-1" },
  visible: true,
  draftId: "07bf24b4-c5c7-41ab-a613-98333fe58747",
  privateDraft: "Private unresolved checkout body",
  withDraft: true,
  api: {
    admitCheckoutOperation: vi.fn(),
    listCheckoutOperations: vi.fn(),
    getCheckoutOperation: vi.fn(),
    checkCheckoutOperation: vi.fn(),
    listDrafts: vi.fn().mockResolvedValue([]),
  },
}));

vi.mock("@/lib/api", () => ({
  telegramAdSalesApi: fixtures.api,
  accountApi: { shell: vi.fn() },
}));
vi.mock("@/providers/app-shell-workspace", () => ({
  useAppShellWorkspace: () => ({ workspaceId: fixtures.scope.workspaceId }),
}));
vi.mock("@/hooks/use-document-visibility", () => ({
  useDocumentVisibility: () => fixtures.visible,
}));
vi.mock("@/providers/i18n-provider", () => ({
  useI18n: () => ({ locale: "en", t: (key: string) => key }),
  useOptionalI18n: () => null,
}));
vi.mock("./ad-sale-modal", () => ({
  AdSaleModal: ({
    open,
    onSubmit,
    onClose,
    headerAction,
    busy,
  }: AdSaleModalProps) =>
    open ? (
      <>
        {headerAction}
        <button
          disabled={busy}
          type="button"
          onClick={() => {
            void onSubmit({
              checkoutDraft: {
                id: fixtures.draftId,
                createdAt: "2030-08-01T10:00:00Z",
              },
              advertiserName: "Checkout fixture",
              advertiserContact: "fixture-advertiser",
              origin: "DIRECT",
              financeSkipped: false,
              accountId: "cash",
              paymentAmount: 125,
              paymentPaidAt: "2030-08-01T10:00:00Z",
              paymentCurrency: "PLN",
              placements: [
                {
                  channelId: "channel-1",
                  scheduledAt: "2030-08-02T10:00:00Z",
                  timezone: "Europe/Warsaw",
                  agreedPrice: 125,
                  minimumPrice: 100,
                  recommendedPrice: 125,
                  expectedViews: 1000,
                  pricingMode: "FIXED",
                  managedPostDraft: fixtures.withDraft
                    ? {
                        title: "Test",
                        text: fixtures.privateDraft,
                        imageUrls: [],
                        buttonRows: [],
                      }
                    : null,
                },
              ],
            })
              .then(onClose)
              .catch(() => undefined);
          }}
        >
          Create sale
        </button>
      </>
    ) : null,
}));

const operation: TelegramAdSaleCheckoutOperation = {
  id: "operation-1",
  saleId: "sale-1",
  financeSkipped: false,
  status: "PENDING",
  createdAt: "2030-08-01T10:00:00Z",
  total: 1,
  completed: 0,
  stages: [
    {
      placementId: "placement-1",
      channelId: "channel-1",
      scheduledAt: "2030-08-02T10:00:00Z",
      status: "PENDING_DRAFT",
    },
  ],
};

function provider() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(accountKeys.shell(), { id: fixtures.scope.actorId });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
}

type SubmitAdSale = ComponentProps<typeof AdSalesCheckoutDialogs>["submitAdSale"];

function checkoutDialog(submitAdSale = vi.fn<SubmitAdSale>()) {
  return (
    <AdSalesCheckoutDialogs
      adSaleModalOpen
      setAdSaleModalOpen={vi.fn()}
      accounts={[]}
      channels={[]}
      networks={[]}
      productsByChannelId={{}}
      settings={undefined}
      workspaceTimezone="Europe/Warsaw"
      adSaleSeedSlot={null}
      submitAdSale={submitAdSale}
    />
  );
}

describe("durable Ad Sales checkout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fixtures.withDraft = true;
    fixtures.visible = true;
    fixtures.scope.workspaceId = "workspace-1";
    fixtures.scope.actorId = "actor-1";
    fixtures.api.listCheckoutOperations.mockResolvedValue([]);
    fixtures.api.getCheckoutOperation.mockResolvedValue(operation);
  });
  afterEach(() => vi.useRealTimers());

  it("uses the same command after a lost response and keeps the checkout body out of query caches", async () => {
    const { client, wrapper } = provider();
    fixtures.api.admitCheckoutOperation
      .mockRejectedValueOnce(new Error("Response lost"))
      .mockResolvedValueOnce(operation);
    fixtures.api.listCheckoutOperations.mockResolvedValue([operation]);
    const first = render(checkoutDialog(), { wrapper });
    expect(fixtures.api.listCheckoutOperations).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Create sale" }));
    await waitFor(() =>
      expect(fixtures.api.admitCheckoutOperation).toHaveBeenCalledTimes(1),
    );
    first.unmount();
    render(checkoutDialog(), { wrapper });
    fireEvent.click(screen.getByRole("button", { name: "Create sale" }));
    await screen.findByText("adSales.checkout.paymentRecorded");
    const [firstRequest, secondRequest] =
      fixtures.api.admitCheckoutOperation.mock.calls;
    expect(firstRequest).toEqual(secondRequest);
    expect(secondRequest).toEqual([
      fixtures.scope,
      expect.objectContaining({ clientCommandId: fixtures.draftId }),
    ]);
    expect(
      screen.getByRole("link", { name: "adSales.checkout.openSale" }),
    ).toHaveAttribute("href", "/ad-sales/sales?saleId=sale-1");
    expect(
      JSON.stringify(
        client
          .getQueryCache()
          .getAll()
          .map((entry) => entry.state.data),
      ),
    ).not.toContain(fixtures.privateDraft);
    expect(client.getMutationCache().getAll()).toHaveLength(0);
  });

  it("opens existing work only on request and does not show a previous actor's receipt", async () => {
    const { client, wrapper } = provider();
    fixtures.api.listCheckoutOperations.mockResolvedValueOnce([
      {
        ...operation,
        status: "CHECK_REQUIRED",
        financeSkipped: true,
        stages: operation.stages.map((stage) => ({
          ...stage,
          status: "CHECK_REQUIRED",
        })),
      },
    ]);
    const { rerender } = render(checkoutDialog(), { wrapper });
    fireEvent.click(
      screen.getByRole("button", { name: "adSales.checkout.history" }),
    );
    await screen.findByText("adSales.checkout.checkHint");
    expect(screen.getByText("adSales.checkout.withoutPayment")).toBeVisible();
    await act(async () => {
      fixtures.scope.actorId = "actor-2";
      client.setQueryData(accountKeys.shell(), { id: fixtures.scope.actorId });
      rerender(checkoutDialog());
    });
    expect(screen.queryByText("adSales.checkout.checkHint")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "adSales.checkout.history" }),
    );
    expect(await screen.findByText("adSales.checkout.empty")).toBeVisible();
    expect(fixtures.api.listCheckoutOperations).toHaveBeenLastCalledWith(
      fixtures.scope,
      expect.any(AbortSignal),
    );
  });

  it("leaves a checkout without drafts on the synchronous path", async () => {
    fixtures.withDraft = false;
    const { wrapper } = provider();
    const submit = vi
      .fn<SubmitAdSale>()
      .mockRejectedValue(new Error("Fixture"));
    render(checkoutDialog(submit), { wrapper });
    fireEvent.click(screen.getByRole("button", { name: "Create sale" }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(fixtures.api.admitCheckoutOperation).not.toHaveBeenCalled();
  });

  it("keeps the original payment key when a draft is removed after a lost response", async () => {
    const { wrapper } = provider();
    const submit = vi.fn<SubmitAdSale>().mockRejectedValue(new Error("Fixture"));
    fixtures.api.admitCheckoutOperation.mockRejectedValueOnce(new Error("Response lost"));
    const { rerender } = render(checkoutDialog(submit), { wrapper });
    const create = screen.getByRole("button", { name: "Create sale" });
    fireEvent.click(create);
    await waitFor(() => expect(fixtures.api.admitCheckoutOperation).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(create).toBeEnabled());
    fixtures.withDraft = false;
    rerender(checkoutDialog(submit));
    fireEvent.click(create);
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    const [, synchronousCheckout, scope] = submit.mock.calls[0];
    expect(synchronousCheckout.payment?.idempotencyKey).toBe(fixtures.draftId);
    expect(synchronousCheckout.placements[0]?.managedPostDraft).toBeNull();
    expect(scope).toEqual(fixtures.scope);
    expect(fixtures.api.admitCheckoutOperation).toHaveBeenCalledWith(
      fixtures.scope,
      expect.objectContaining({ checkout: expect.objectContaining({
        payment: expect.objectContaining({ idempotencyKey: fixtures.draftId }),
      }) }),
    );
  });

  it("reconciles publication reads when admission already returns a scheduled receipt", async () => {
    fixtures.api.admitCheckoutOperation.mockResolvedValueOnce({
      ...operation,
      completed: 1,
      status: "SCHEDULED",
      stages: operation.stages.map((stage) => ({ ...stage, status: "SCHEDULED" })),
    });
    const { client, wrapper } = provider();
    const invalidation = vi.spyOn(client, "invalidateQueries");
    render(checkoutDialog(), { wrapper });
    fireEvent.click(screen.getByRole("button", { name: "Create sale" }));
    await screen.findByText("adSales.checkout.paymentRecorded");
    expect(invalidation.mock.calls.filter(([options]) =>
      JSON.stringify(options?.queryKey) === JSON.stringify(telegramPublicationScheduleKeys.calendarRoot()),
    )).toHaveLength(1);
  });

  it("verifies the existing operation explicitly without submitting checkout again", async () => {
    const needsCheck: TelegramAdSaleCheckoutOperation = {
      ...operation,
      status: "CHECK_REQUIRED",
      stages: operation.stages.map((stage) => ({
        ...stage,
        status: "CHECK_REQUIRED",
      })),
    };
    fixtures.api.listCheckoutOperations.mockResolvedValue([needsCheck]);
    fixtures.api.checkCheckoutOperation
      .mockRejectedValueOnce(new Error("Fixture transport failure"))
      .mockResolvedValueOnce({
        ...operation,
        status: "SCHEDULED",
        completed: 1,
        stages: operation.stages.map((stage) => ({
          ...stage,
          status: "SCHEDULED",
        })),
      });
    const { wrapper } = provider();
    render(checkoutDialog(), { wrapper });
    fireEvent.click(
      screen.getByRole("button", { name: "adSales.checkout.history" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "adSales.checkout.verify" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "adSales.checkout.verificationError",
    );
    fireEvent.click(
      screen.getByRole("button", { name: "adSales.checkout.verify" }),
    );
    await screen.findByText("adSales.placementStatus.scheduled");
    expect(fixtures.api.checkCheckoutOperation).toHaveBeenLastCalledWith(
      fixtures.scope,
      operation.id,
    );
    expect(fixtures.api.admitCheckoutOperation).not.toHaveBeenCalled();
  });

  it("checks only visible active work and stops after a terminal response", async () => {
    vi.useFakeTimers();
    const { wrapper } = provider();
    fixtures.api.listCheckoutOperations.mockResolvedValue([operation]);
    fixtures.api.getCheckoutOperation.mockResolvedValue({
      ...operation,
      status: "SCHEDULED",
      completed: 1,
      stages: operation.stages.map((stage) => ({
        ...stage,
        status: "SCHEDULED",
      })),
    });
    const { result, rerender } = renderHook(
      ({ open }) => useAdSaleCheckoutStatus(fixtures.scope, open),
      { wrapper, initialProps: { open: true } },
    );
    const tick = async (ms: number) => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    };
    await tick(1);
    expect(result.current.operation?.status).toBe("PENDING");
    fixtures.visible = false;
    rerender({ open: true });
    await tick(10_000);
    expect(fixtures.api.getCheckoutOperation).not.toHaveBeenCalled();
    fixtures.visible = true;
    rerender({ open: true });
    await tick(2500);
    await tick(1);
    expect(result.current.operation?.status).toBe("SCHEDULED");
    await tick(10_000);
    expect(fixtures.api.getCheckoutOperation).toHaveBeenCalledTimes(1);
    rerender({ open: false });
    await tick(10_000);
    expect(fixtures.api.getCheckoutOperation).toHaveBeenCalledTimes(1);
  });
});
