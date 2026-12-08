import { StrictMode, type ComponentProps } from "react";
import * as apiClient from "@/lib/http/api-client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError } from "axios";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import type { TelegramAdSale, TelegramAdSalePlacementDraftScheduleOperation, TelegramAdSalePlacementDraftScheduleRequest, TelegramAdSalePlacementEditReceiptRequest, TelegramAdSalePriceBatchOperation, TelegramAdSalePriceBatchRequest } from "@telegram-system/shared";
import { setAccessToken, clearAccessToken } from "@/lib/features/identity/auth";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import { AdSalesSaleDetailsDialog } from "./ad-sales-sale-details-dialog";
import { AdSalesPostLinkDialogs } from "./ad-sales-post-link-dialogs";
import { compareAndStoreDraftSchedule, readPlacementDraftSchedule } from "./ad-sales-placement-draft-schedule-command";
import { compareAndStorePlacementPriceBatch, readPlacementPriceBatch } from "./ad-sales-placement-price-batch-command";
import { useAdSalesPlacementPriceBatch } from "./use-ad-sales-placement-price-batch";
import { assertSalePlacementEditReady, persistPlacementEdit, readPlacementEdit } from "./ad-sales-placement-edit-command";

const state = vi.hoisted(() => ({
  scope: { actorId: "actor-a", workspaceId: "workspace-a" },
  submit: vi.fn(), receipt: vi.fn(), getSale: vi.fn(), proof: vi.fn(), workflow: vi.fn(),
  startOperation: vi.fn(), pushToast: vi.fn(), attach: vi.fn(), reconcile: vi.fn(),
  settings: vi.fn(), admitDraft: vi.fn(), readDraft: vi.fn(), checkDraft: vi.fn(), nativeCheck:vi.fn(), publish:vi.fn(), reconcilePublished:vi.fn(), batchAdmit:vi.fn(), batchGet:vi.fn(), batchCancel:vi.fn(), nativeRescheduleAdmit:vi.fn(), nativeRescheduleList:vi.fn(), nativeRescheduleDetail:vi.fn(), nativeRescheduleCancel:vi.fn(),
}));
vi.mock("@/hooks/use-active-api-request-scope", () => ({
  useActiveApiRequestScope: () => state.scope,
  apiRequestScopeKey: (workspaceId: string, actorId: string) => JSON.stringify([workspaceId, actorId]),
}));
vi.mock("@/lib/api", async (importOriginal) => {
  const api = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...api,
    telegramAdSalesApi: {
      ...api.telegramAdSalesApi,
      editPlacementWithReceipt: state.submit,
      admitPlacementNativeReschedule:state.nativeRescheduleAdmit, listPlacementNativeReschedules:state.nativeRescheduleList, getPlacementNativeReschedule:state.nativeRescheduleDetail,cancelPlacementNativeReschedule:state.nativeRescheduleCancel,
      getPlacementEditReceipt: state.receipt,
      getSale: (...args: Parameters<typeof api.telegramAdSalesApi.getSale>) => args[2] ? state.proof(...args) : state.getSale(...args),
      saveSaleWorkflow: state.workflow,
      attachManagedPost: state.attach,
      reconcileSale: state.reconcile,
      getWorkspaceSettings: state.settings,
      admitPlacementDraftSchedule: state.admitDraft,
      getPlacementDraftSchedule: state.readDraft,
      checkPlacementDraftSchedule: state.checkDraft,
      checkNativePlacementPublication:state.nativeCheck,
      admitPlacementPriceBatch:state.batchAdmit, getPlacementPriceBatch:state.batchGet, cancelPlacementPriceBatch:state.batchCancel,
      publishPlacement:state.publish,
      reconcilePublishedPlacement:state.reconcilePublished,
    },
  };
});
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ startOperation: state.startOperation, pushToast: state.pushToast }),
}));
vi.mock("@/components/features/workspace/member-select", () => ({
  MemberSelect: () => <div>Member selector</div>,
}));
vi.mock("@/components/icons/icon-avatar", () => ({
  IconAvatar: ({ label }: { label?: string }) => <span aria-label={label} />,
}));
vi.mock("./placement-post/placement-post-composer", () => ({
  PlacementPostComposer: ({ draft, onChange }: {
    draft: { text: string };
    onChange: (value: { draft: { text: string }; telegramPostId: null }) => void;
  }) => <input aria-label="Synthetic draft text" value={draft.text}
    onChange={(event) => onChange({ draft: { ...draft, text: event.target.value }, telegramPostId: null })} />,
}));
vi.mock("./ad-sale-placement-bot-actions", () => ({ AdSalePlacementBotActions: () => null }));

const expectedUpdatedAt = "2026-11-30T12:00:00.000Z";
const resultUpdatedAt = "2026-11-30T12:01:00.000Z";

function fixture(): TelegramAdSale {
  return {
    id: "sale-qa", workspaceId: state.scope.workspaceId, advertiserId: null,
    advertiserName: "Synthetic buyer", advertiserTelegram: null, title: null, origin: "DIRECT",
    assignedMemberId: "member-qa", status: "RESERVED", settlementCurrency: "UAH",
    totalAgreedAmount: "100", totalPaidAmount: "0", updatedAt: expectedUpdatedAt,
    placements: [{
      id: "placement-qa", workspaceId: state.scope.workspaceId, telegramAdSaleId: "sale-qa",
      telegramChannelId: "channel-qa", telegramAdProductId: "format-qa",
      topDurationMinutesSnapshot: 120, feedDurationHoursSnapshot: 48, deleteAfterHoursSnapshot: 48,
      isPermanentSnapshot: false, scheduledAt: "2026-12-12T16:00:00.000Z", timezone: "Europe/Warsaw",
      agreedPrice: "100", recommendedPrice: "170", minimumPrice: "100", currency: "UAH",
      status: "SCHEDULED", manualPriceReason: null, updatedAt: expectedUpdatedAt,
      managedPostId: "post-qa",
      managedPost: {
        id: "post-qa", title: "Synthetic campaign", text: "Fixture", imageUrls: [], buttonRows: [],
        status: "SCHEDULED", telegramRemoteStatus: "SCHEDULED", telegramMessageIds: [],
        telegramMessageUrls: [], publishedAt: null,
        scheduledAt: "2026-12-12T16:10:00.000Z", lastError: null,
      },
    }],
    payments: [],
  } as unknown as TelegramAdSale;
}
function nativePendingSale(scheduledAt="2020-01-01T10:00:00.000Z") {
  const sale=fixture();
  const placement=sale.placements[0];
  placement.scheduledAt=scheduledAt;
  placement.managedPost={...placement.managedPost!,scheduledAt,status:"SCHEDULED",nativeScheduleLineageRequired:true,nativeSchedulePublicationVerifiedAt:null};
  return sale;
}
const nativeProof={operationId:"native-op-qa",managedPostId:"post-qa",publishedAt:"2020-01-01T10:01:00.000Z",messageIds:["102"],verifiedAt:"2020-01-01T10:02:00.000Z"};
function nativeVerifiedSale(sale:TelegramAdSale):TelegramAdSale {
  return {...sale,updatedAt:resultUpdatedAt,placements:sale.placements.map(p=>({...p,updatedAt:resultUpdatedAt,status:"PUBLISHED",publishedAt:nativeProof.publishedAt,plannedDeleteAt:"2020-01-03T10:01:00.000Z",managedPost:{...p.managedPost!,status:"PUBLISHED",telegramRemoteStatus:"PUBLISHED",publishedAt:nativeProof.publishedAt,telegramMessageIds:nativeProof.messageIds,nativeSchedulePublicationVerifiedAt:nativeProof.verifiedAt}}))};
}
const updated = (sale: TelegramAdSale) => ({
  ...sale, updatedAt: resultUpdatedAt,
  placements: sale.placements.map((p) => ({ ...p, updatedAt: resultUpdatedAt, agreedPrice: "150" })),
});
function result(payload: TelegramAdSalePlacementEditReceiptRequest) {
  return {
    id: "receipt-qa", saleId: "sale-qa", placementId: "placement-qa",
    clientCommandId: payload.clientCommandId, status: "SUCCESS",
    acceptedAt: resultUpdatedAt, expectedUpdatedAt, resultUpdatedAt,
  };
}
function httpError(status: number) {
  const error = new AxiosError("Fixture failure");
  error.response = { status } as NonNullable<AxiosError["response"]>;
  return error;
}
function setScope(actorId: string, workspaceId: string) {
  state.scope = { actorId, workspaceId };
  localStorage.setItem("selected-workspace-id", workspaceId);
  setAccessToken(`test.${btoa(JSON.stringify({ sub: actorId }))}.test`);
}
function setup(sale: TelegramAdSale = fixture(), suppliedClient?: QueryClient, seedProp = true) {
  const client = suppliedClient ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (seedProp && !client.getQueryData(telegramAdSalesKeys.detail(sale.id)))
    client.setQueryData(telegramAdSalesKeys.detail(sale.id), sale);
  state.proof.mockImplementation(async () => sale);
  const setSelectedSaleId = vi.fn();
  const shared: Omit<ComponentProps<typeof AdSalesSaleDetailsDialog>, "selectedSale"> = {
    selectedSaleId: sale.id, setSelectedSaleId,
    accounts: [], channels: [{ id: "channel-qa", title: "Synthetic channel" } as never],
    productsByChannelId: {}, settings: undefined, rates: undefined, queryClient: client,
    setPostEditorPlacement: vi.fn(), setPostTitle: vi.fn(), setPostText: vi.fn(),
    setPostImages: vi.fn(), refreshSaleAfterMutation: vi.fn().mockResolvedValue(undefined),
  };
  function Harness() {
    const detail = useQuery<TelegramAdSale>({
      queryKey: telegramAdSalesKeys.detail(sale.id), enabled: false, queryFn: state.getSale,
    });
    return <AdSalesSaleDetailsDialog {...shared} selectedSale={detail.data ?? null} />;
  }
  const tree = () => <QueryClientProvider client={client}><Harness /></QueryClientProvider>;
  const view = render(tree());
  return { ...view, refresh: () => view.rerender(tree()), client, setSelectedSaleId };
}
async function editPrice(price = "150") {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Edit placement Synthetic channel" }));
  const input = screen.getByLabelText("Price (UAH)");
  await user.clear(input);
  await user.type(input, price);
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  return user;
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  setScope("actor-a", "workspace-a");
  state.submit.mockReset();
  state.receipt.mockReset();
  state.getSale.mockReset();
  state.proof.mockReset();
  state.nativeCheck.mockReset();
  state.nativeRescheduleAdmit.mockReset();state.nativeRescheduleList.mockReset().mockResolvedValue([]);state.nativeRescheduleDetail.mockReset();state.nativeRescheduleCancel.mockReset();
  state.batchAdmit.mockReset();state.batchGet.mockReset();state.batchCancel.mockReset();
  state.workflow.mockReset();
  state.attach.mockReset();
  state.reconcile.mockReset();
  state.settings.mockReset().mockResolvedValue({ placementDraftScheduleEnabled: false });
  state.admitDraft.mockReset();
  state.readDraft.mockReset();
  state.checkDraft.mockReset();
  state.startOperation.mockReturnValue({ update: vi.fn(), succeed: vi.fn(), fail: vi.fn() });
});
afterEach(() => { cleanup(); clearAccessToken(); sessionStorage.clear(); localStorage.clear(); });

describe("AdSalesSaleDetailsDialog bounded price edit", () => {
  it("persists only the sparse price command before dispatch, reconciles the receipt and never reschedules an out-of-sync post", async () => {
    const sale = fixture();
    state.submit.mockImplementation(async (scope, saleId, placementId, payload) => {
      expect(readPlacementEdit(scope, saleId)).toEqual({ placementId, payload });
      expect(payload.edit).toEqual({ expectedUpdatedAt, agreedPrice: 150 });
      return result(payload);
    });
    state.getSale.mockResolvedValue(updated(sale));
    const view = setup(sale);
    const user = await editPrice();
    await screen.findByText("The latest deal is loaded.");
    expect(screen.getByText("The price edit was accepted.")).toBeTruthy();
    expect(state.submit).toHaveBeenCalledTimes(1);
    expect(state.receipt).not.toHaveBeenCalled();
    expect(state.workflow).not.toHaveBeenCalled();
    expect(state.getSale).toHaveBeenCalledWith(sale.id, state.scope);
    expect(state.proof).toHaveBeenCalledExactlyOnceWith(sale.id, state.scope, expect.any(AbortSignal));
    expect(view.setSelectedSaleId).not.toHaveBeenCalled();
    expect(() => assertSalePlacementEditReady(state.scope, sale.id)).toThrow(/pending/);
    await user.click(screen.getByRole("button", { name: "Return to deal" }));
    await screen.findByRole("button", { name: "Edit placement Synthetic channel" });
    expect(readPlacementEdit(state.scope, sale.id)).toBeNull();
    expect(view.client.getQueryData(telegramAdSalesKeys.detail(sale.id))).toEqual(updated(sale));
    expect(state.proof).toHaveBeenCalledTimes(1);
  });

  it("lost 503 plus failed exact lookup: reopening verifies the same UUID without another POST", async () => {
    const sale = fixture();
    state.submit.mockRejectedValue(httpError(503));
    state.receipt.mockRejectedValueOnce(httpError(503));
    const view = setup(sale);
    await editPrice();
    await screen.findByText(/outcome is unverified/);
    const pending = readPlacementEdit(state.scope, sale.id)!;
    expect(screen.queryByRole("button", { name: "Edit placement Synthetic channel" })).toBeNull();
    view.unmount();
    sessionStorage.clear();
    state.receipt.mockResolvedValue(result(pending.payload));
    state.getSale.mockResolvedValue(updated(sale));
    setup(sale, undefined, false);
    await screen.findByText("The latest deal is loaded.");
    expect(state.submit).toHaveBeenCalledTimes(1);
    expect(state.receipt).toHaveBeenLastCalledWith(state.scope, sale.id, pending.placementId, pending.payload.clientCommandId);
    expect(state.workflow).not.toHaveBeenCalled();
  });

  it.each([400, 503])("retains a %s command and retries the identical body only after exact 404 and current version proof", async (status) => {
    const sale = fixture();
    state.submit.mockRejectedValueOnce(httpError(status)).mockImplementation(async (_scope, _sale, _placement, payload) => result(payload));
    state.receipt.mockRejectedValue(httpError(404));
    state.getSale.mockResolvedValueOnce(sale).mockResolvedValue(updated(sale));
    setup(sale);
    const user = await editPrice();
    await screen.findByRole("button", { name: "Retry same edit" });
    const original = state.submit.mock.calls[0];
    expect(state.submit).toHaveBeenCalledTimes(1);
    expect(readPlacementEdit(state.scope, sale.id)).toEqual({ placementId: original[2], payload: original[3] });
    expect(screen.queryByRole("button", { name: "Return to deal" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Dismiss obsolete/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Retry same edit" }));
    await screen.findByText("The latest deal is loaded.");
    expect(state.submit.mock.calls[1]).toEqual(original);
    expect(state.workflow).not.toHaveBeenCalled();
  });

  it("requires exact second 404 after a newer version and explicit dismissal before a new command", async () => {
    const sale = fixture();
    state.submit.mockRejectedValueOnce(httpError(409)).mockImplementation(async (_scope, _sale, _placement, payload) => ({
      ...result(payload), expectedUpdatedAt: resultUpdatedAt,
    }));
    state.receipt.mockRejectedValue(httpError(404));
    state.getSale.mockResolvedValue(updated(sale));
    setup(sale);
    const user = await editPrice();
    const dismiss = await screen.findByRole("button", { name: "Dismiss obsolete edit and reload deal" });
    expect(state.receipt).toHaveBeenCalledTimes(2);
    expect(state.submit).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Retry same edit" })).toBeNull();
    const oldCommand = readPlacementEdit(state.scope, sale.id)!;
    await user.click(dismiss);
    await screen.findByRole("button", { name: "Edit placement Synthetic channel" });
    expect(readPlacementEdit(state.scope, sale.id)).toBeNull();
    await editPrice("160");
    await waitFor(() => expect(state.submit).toHaveBeenCalledTimes(2));
    const newCommand = state.submit.mock.calls[1][3];
    expect(newCommand.clientCommandId).not.toBe(oldCommand.payload.clientCommandId);
    expect(newCommand.edit).toEqual({ expectedUpdatedAt: resultUpdatedAt, agreedPrice: 160 });
    expect(state.workflow).not.toHaveBeenCalled();
  });

  it("accepts a receipt on the second exact lookup instead of dismissing a late committed edit", async () => {
    const sale = fixture();
    state.submit.mockRejectedValue(httpError(503));
    state.receipt.mockRejectedValueOnce(httpError(404)).mockImplementation(async (_scope, _sale, _placement, commandId) => ({
      ...result({ clientCommandId: commandId, edit: { expectedUpdatedAt, agreedPrice: 150 } }),
    }));
    state.getSale.mockResolvedValue(updated(sale));
    setup(sale);
    await editPrice();
    await screen.findByText("The latest deal is loaded.");
    expect(state.receipt).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: /Dismiss obsolete/ })).toBeNull();
    expect(state.submit).toHaveBeenCalledTimes(1);
  });

  it("retains the accepted receipt if detail refresh fails; blocks further mutations until a fresh read", async () => {
    const sale = fixture();
    state.submit.mockImplementation(async (_scope, _sale, _placement, payload) => result(payload));
    state.getSale.mockRejectedValueOnce(httpError(503)).mockResolvedValue(updated(sale));
    setup(sale);
    const user = await editPrice();
    await screen.findByText("The latest deal could not be loaded. Refresh before editing again.");
    expect(screen.queryByRole("button", { name: "Return to deal" })).toBeNull();
    expect(() => assertSalePlacementEditReady(state.scope, sale.id)).toThrow(/pending/);
    await user.click(screen.getByRole("button", { name: "Refresh latest deal" }));
    await screen.findByText("The latest deal is loaded.");
    expect(state.submit).toHaveBeenCalledTimes(1);
    expect(state.receipt).not.toHaveBeenCalled();
  });

  it("recovers a committed LOCAL publication schedule receipt without retrying the edit", async () => {
    const sale = fixture();
    const original = sale.placements[0];
    original.managedPost = { ...original.managedPost!, sourceType:"BOT", scheduleMode:"LOCAL", telegramRemoteStatus:"NONE", updatedAt:expectedUpdatedAt, scheduledAt:original.scheduledAt };
    let receipt: ReturnType<typeof result> & { publicationReschedule: NonNullable<import("@telegram-system/shared").TelegramAdSalePlacementEditReceipt["publicationReschedule"]> };
    state.submit.mockImplementation(async (scope, saleId, placementId, payload: TelegramAdSalePlacementEditReceiptRequest) => {
      expect(readPlacementEdit(scope, saleId)).toEqual({placementId,payload});
      expect(payload.edit).toEqual({expectedUpdatedAt,scheduledAt:"2026-12-13T16:00:00.000Z",expectedManagedPostId:original.managedPostId,expectedManagedPostUpdatedAt:expectedUpdatedAt,originalManagedScheduledAt:original.scheduledAt});
      receipt={...result(payload),publicationReschedule:{managedPostId:original.managedPostId!,sourceId:"fixture-bot",originalScheduledAt:original.scheduledAt,originalPlacementScheduledAt:original.scheduledAt,scheduledAt:payload.edit.scheduledAt!,expectedRevision:expectedUpdatedAt,resultRevision:resultUpdatedAt}};
      throw httpError(503);
    });
    state.receipt.mockImplementation(async()=>receipt);
    state.getSale.mockResolvedValue({...sale,placements:[{...original,updatedAt:resultUpdatedAt,scheduledAt:"2026-12-13T16:00:00.000Z",scheduledManagedAt:"2026-12-13T16:00:00.000Z",managedPost:{...original.managedPost,scheduledAt:"2026-12-13T16:00:00.000Z",updatedAt:resultUpdatedAt}}]});
    setup(sale);
    const user=userEvent.setup();
    await user.click(await screen.findByRole("button", {name:"Edit placement Synthetic channel"}));
    await user.click(screen.getByRole("button", {name:"Select Publication date"}));
    await user.click(screen.getAllByRole("button", {name:/^13$/})[0]);
    await user.click(screen.getByRole("button", {name:"Save changes"}));
    await screen.findByText("The latest deal is loaded.");
    expect(screen.getByText("The publication schedule was accepted.")).toBeInTheDocument();
    expect(state.submit).toHaveBeenCalledTimes(1);
    expect(state.workflow).not.toHaveBeenCalled();
    expect(state.receipt).toHaveBeenCalledTimes(1);
  });

  it("recovers a confirmed NATIVE placement operation after a lost admission response", async () => {
    const sale=fixture();const placement=sale.placements[0];
    placement.managedPost={...placement.managedPost!,sourceType:"MTPROTO",scheduleMode:"TELEGRAM_NATIVE",telegramRemoteStatus:"SCHEDULED",scheduledAt:placement.scheduledAt,updatedAt:expectedUpdatedAt};
    state.nativeRescheduleAdmit.mockImplementation(async(_scope,saleId,placementId,channelId,postId,command)=>{
      expect([saleId,placementId,channelId,postId]).toEqual([sale.id,placement.id,placement.telegramChannelId,placement.managedPostId]);
      expect(command).toMatchObject({originalScheduledAt:placement.scheduledAt,scheduledAt:"2026-12-13T16:00:00.000Z",expectedRevision:expectedUpdatedAt,expectedPlacementRevision:expectedUpdatedAt,originalPlacementScheduledAt:placement.scheduledAt});
      const receipt={...command,id:"native-op",postId,channelId,status:"SUCCESS",acceptedAt:resultUpdatedAt,updatedAt:resultUpdatedAt,canCancel:false,originalMessageIds:["101"],resultMessageIds:["202"],resultRevision:resultUpdatedAt,adPlacement:{saleId,placementId,expectedRevision:expectedUpdatedAt,originalScheduledAt:placement.scheduledAt,resultRevision:resultUpdatedAt}};
      state.nativeRescheduleList.mockResolvedValue([receipt]);state.nativeRescheduleDetail.mockResolvedValue(receipt);
      state.getSale.mockResolvedValue({...sale,placements:[{...placement,updatedAt:resultUpdatedAt,scheduledAt:command.scheduledAt,scheduledManagedAt:command.scheduledAt,managedPost:{...placement.managedPost,updatedAt:resultUpdatedAt,scheduledAt:command.scheduledAt}}]});
      throw httpError(503);
    });
    setup(sale);
    const user=userEvent.setup();
    await user.click(await screen.findByRole("button",{name:"Edit placement Synthetic channel"}));
    await user.click(screen.getByRole("button",{name:"Select Publication date"}));
    await user.click(screen.getAllByRole("button",{name:/^13$/})[0]);
    await user.click(screen.getByRole("button",{name:"Save changes"}));
    await waitFor(()=>expect(state.nativeRescheduleAdmit).toHaveBeenCalledTimes(1));
    await user.click(await screen.findByRole("button",{name:"Check receipt"}));
    await screen.findByText("Publication schedule confirmed");
    await waitFor(()=>expect(screen.getByRole("button",{name:"Return to deal"})).toBeEnabled());
    expect(screen.getByText(/Confirmed Telegram messages: 202/)).toBeInTheDocument();
    await user.click(screen.getByRole("button",{name:"Return to deal"}));
    expect(state.nativeRescheduleAdmit).toHaveBeenCalledTimes(1);
    expect(state.workflow).not.toHaveBeenCalled();
    expect(state.submit).not.toHaveBeenCalled();
  });

  it("keeps an explicit publication date change on the existing workflow without a receipt command", async () => {
    const sale = fixture();
    const next = { ...sale, placements: sale.placements.map((p) => ({ ...p, scheduledAt: "2026-12-13T16:00:00.000Z" })) };
    state.workflow.mockResolvedValue(next);
    setup(sale);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Edit placement Synthetic channel" }));
    await user.click(screen.getByRole("button", { name: "Select Publication date" }));
    await user.click(screen.getAllByRole("button", { name: /^13$/ })[0]);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(state.workflow).toHaveBeenCalledTimes(1));
    expect(state.workflow.mock.calls[0][1].placements[0].scheduledAt).toBe("2026-12-13T16:00:00.000Z");
    expect(state.submit).not.toHaveBeenCalled();
    expect(readPlacementEdit(state.scope, sale.id)).toBeNull();
  });

  it("fails closed for a price-only edit without an authoritative baseline version", async () => {
    const sale = fixture();
    sale.placements[0].updatedAt = undefined as unknown as string;
    setup(sale);
    await editPrice();
    await screen.findByText("Reload the latest deal before editing the placement price.");
    expect(state.submit).not.toHaveBeenCalled();
    expect(state.workflow).not.toHaveBeenCalled();
  });

  it("does not unlock from a mismatched receipt or a missing placement read", async () => {
    const sale = fixture();
    state.submit.mockImplementation(async (_scope, _sale, _placement, payload) => ({
      ...result(payload), clientCommandId: crypto.randomUUID(),
    }));
    state.receipt.mockRejectedValue(httpError(404));
    state.getSale.mockResolvedValue({ ...sale, placements: [] });
    setup(sale);
    await editPrice();
    await screen.findByText(/outcome is unverified/);
    expect(screen.queryByRole("button", { name: "Return to deal" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry same edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Dismiss obsolete/ })).toBeNull();
    expect(readPlacementEdit(state.scope, sale.id)).not.toBeNull();
    expect(state.workflow).not.toHaveBeenCalled();
  });

  it("never shows the previous actor's retained sale prop if the new actor's scoped detail read is forbidden", async () => {
    const sale = { ...fixture(), advertiserName: "Actor A private buyer" };
    const view = setup(sale);
    await screen.findByRole("button", { name: "Edit placement Synthetic channel" });
    expect(screen.getByText(/Actor A private buyer/)).toBeTruthy();
    const actorBScope = { actorId: "actor-b", workspaceId: "workspace-a" };
    // Simulate both an old canonical prop and a previously cached scope entry.
    view.client.setQueryData(telegramAdSalesKeys.scopedDetail(actorBScope.workspaceId, actorBScope.actorId, sale.id), sale);
    let reject!: (reason: unknown) => void;
    state.proof.mockReturnValue(new Promise((_resolve, fail) => { reject = fail; }));
    act(() => setScope(actorBScope.actorId, actorBScope.workspaceId));
    view.refresh();
    expect(screen.queryByText(/Actor A private buyer/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit placement Synthetic channel" })).toBeNull();
    await waitFor(() => expect(state.proof).toHaveBeenLastCalledWith(sale.id, actorBScope, expect.any(AbortSignal)));
    await act(async () => reject(httpError(403)));
    expect(await screen.findByText("Could not load this deal in the active account and workspace.")).toBeTruthy();
    expect(screen.queryByText(/Actor A private buyer/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(view.client.getQueryData(telegramAdSalesKeys.detail(sale.id))).toEqual(sale);
    expect(state.submit).not.toHaveBeenCalled();
    expect(state.workflow).not.toHaveBeenCalled();
    state.proof.mockResolvedValue({ ...sale, advertiserName: "Actor B verified buyer" });
    await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText(/Actor B verified buyer/)).toBeTruthy();
    expect(screen.queryByText(/Actor A private buyer/)).toBeNull();
  });

  it.each([
    ["actor-b", "workspace-a"],
    ["actor-a", "workspace-b"],
  ])("does not carry an in-flight receipt into scope %s / %s", async (actor, workspace) => {
    const sale = fixture();
    const original = { ...state.scope };
    let resolve!: (value: ReturnType<typeof result>) => void;
    state.submit.mockReturnValue(new Promise((r) => { resolve = r; }));
    const view = setup(sale);
    await editPrice();
    const pending = readPlacementEdit(original, sale.id)!;
    act(() => setScope(actor, workspace));
    view.rerender(<div />);
    setup(fixture());
    await screen.findByRole("button", { name: "Edit placement Synthetic channel" });
    await act(async () => resolve(result(pending.payload)));
    expect(state.getSale).not.toHaveBeenCalled();
    expect(state.receipt).not.toHaveBeenCalled();
    expect(readPlacementEdit(original, sale.id)).toEqual(pending);
    expect(readPlacementEdit(state.scope, sale.id)).toBeNull();
  });
});

describe("AdSalesPostLinkDialogs placement fence", () => {
  function renderPastSlot() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <AdSalesPostLinkDialogs
          pastSlotAssignment={{
            saleId: "sale-qa", placementId: "placement-qa", expectedUpdatedAt,
            channelTitle: "Synthetic channel", slotDateLabel: "12 Dec",
            posts: [{ id: "post-qa", title: "Synthetic post", kind: "telegram", status: "PUBLISHED", dateValue: "" }],
          }}
          setPastSlotAssignment={vi.fn()} selectedPastPostId="post-qa" setSelectedPastPostId={vi.fn()}
          postEditorPlacement={null} setPostEditorPlacement={vi.fn()}
          postTitle="" setPostTitle={vi.fn()} postText="" setPostText={vi.fn()}
          postImages="" setPostImages={vi.fn()} queryClient={client}
        />
      </QueryClientProvider>,
    );
  }
  it("passes the exact frozen checkout placement revision to the dedicated attach API", async () => {
    state.attach.mockResolvedValue(undefined);
    state.reconcile.mockResolvedValue(fixture());
    renderPastSlot();
    await userEvent.setup().click(screen.getByRole("button", { name: /^Save$/ }));
    await waitFor(() => expect(state.attach).toHaveBeenCalledWith("sale-qa", "placement-qa", {
      telegramPostId: "post-qa", expectedUpdatedAt,
    }));
  });

  it("blocks a separate direct post-link mutation while the same deal has a pending receipt", async () => {
    persistPlacementEdit(state.scope, "sale-qa", {
      placementId: "placement-qa", payload: { clientCommandId: crypto.randomUUID(), edit: { expectedUpdatedAt, agreedPrice: 150 } },
    });
    renderPastSlot();
    await userEvent.setup().click(screen.getByRole("button", { name: /^Save$/ }));
    expect(state.attach).not.toHaveBeenCalled();
    expect(state.pushToast).toHaveBeenCalledWith(expect.stringMatching(/pending placement price edit/), "error");
  });
});

function reservedFixture(): TelegramAdSale {
  const sale = fixture();
  return {
    ...sale,
    placements: sale.placements.map((placement) => ({
      ...placement, status: "RESERVED", managedPostId: null, managedPost: null,
    })),
  };
}

function draftReceipt(
  payload: TelegramAdSalePlacementDraftScheduleRequest,
  status: TelegramAdSalePlacementDraftScheduleOperation["status"],
): TelegramAdSalePlacementDraftScheduleOperation {
  return {
    id: "draft-receipt-fixture", clientCommandId: payload.clientCommandId, saleId: "sale-qa",
    placementId: "placement-qa", channelId: payload.expectedChannelId, bookedAt: payload.expectedBookedAt,
    expectedUpdatedAt: payload.expectedUpdatedAt, status,
    managedPostId: status === "DRAFT" ? null : "post-qa",
    attachedPlacementUpdatedAt: status === "DRAFT" ? null : resultUpdatedAt,
    resultPlacementUpdatedAt: status === "SCHEDULED" ? resultUpdatedAt : null,
    resultPostUpdatedAt: status === "SCHEDULED" ? resultUpdatedAt : null,
    attempts: 1, errorCode: null, createdAt: expectedUpdatedAt, updatedAt: resultUpdatedAt,
  };
}

async function prepareDraft(sale: TelegramAdSale) {
  setup(sale);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Edit placement Synthetic channel" }));
  await user.click(screen.getByRole("tab", { name: "Create new post" }));
  await user.click(screen.getByRole("button", { name: "Write by hand" }));
  await user.type(screen.getByRole("textbox", { name: "Synthetic draft text" }), "Fixture Telegram draft");
  return user;
}

describe("AdSalesSaleDetailsDialog draft and schedule", () => {
  it("reads exact progress only while visible and stops when the operation reaches its final state", async () => {
    const sale = reservedFixture();
    const [placement] = sale.placements;
    const payload = {
      clientCommandId: crypto.randomUUID(),
      expectedUpdatedAt: placement.updatedAt,
      expectedBookedAt: placement.scheduledAt,
      expectedChannelId: placement.telegramChannelId,
      draft: { title: "Fixture draft", text: "Fixture post" },
    };
    compareAndStoreDraftSchedule(state.scope, sale.id, null, {
      placementId: placement.id,
      payload,
      admitted: false,
    });
    state.readDraft.mockResolvedValue(draftReceipt(payload, "SCHEDULE"));
    state.getSale.mockResolvedValue(updated(fixture()));
    vi.useFakeTimers();
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    try {
      const view = setup(sale);
      await act(async () => vi.advanceTimersByTimeAsync(1));
      expect(state.readDraft).toHaveBeenCalledTimes(1);

      visibility.mockReturnValue("hidden");
      act(() => document.dispatchEvent(new Event("visibilitychange")));
      await act(async () => vi.advanceTimersByTimeAsync(12_000));
      expect(state.readDraft).toHaveBeenCalledTimes(1);

      state.readDraft.mockResolvedValue(draftReceipt(payload, "SCHEDULED"));
      visibility.mockReturnValue("visible");
      act(() => document.dispatchEvent(new Event("visibilitychange")));
      await act(async () => vi.advanceTimersByTimeAsync(2_501));
      expect(screen.getByText("Scheduling was confirmed for the booked time.")).toBeInTheDocument();
      expect(state.readDraft).toHaveBeenCalledTimes(2);
      await act(async () => vi.advanceTimersByTimeAsync(60_000));
      expect(state.readDraft).toHaveBeenCalledTimes(2);
      expect(state.admitDraft).not.toHaveBeenCalled();
      view.unmount();
      await act(async () => vi.advanceTimersByTimeAsync(60_000));
      expect(state.readDraft).toHaveBeenCalledTimes(2);
    } finally {
      visibility.mockRestore();
      vi.useRealTimers();
    }
  });

  it("persists one exact scoped admission and recovers after 503 and reopen with admission disabled", async () => {
    const sale = reservedFixture();
    state.settings.mockResolvedValue({ placementDraftScheduleEnabled: true });
    state.admitDraft.mockImplementation(async (scope, saleId, placementId, payload) => {
      expect(scope).toEqual(state.scope);
      expect(readPlacementDraftSchedule(scope, saleId)).toEqual({ admitted: false, placementId, payload });
      expect(payload).toEqual({
        clientCommandId: expect.stringMatching(/^[\da-f-]{36}$/i),
        expectedUpdatedAt,
        expectedBookedAt: sale.placements[0].scheduledAt,
        expectedChannelId: sale.placements[0].telegramChannelId,
        draft: { title: "Advertising post", text: "Fixture Telegram draft", imageUrls: [], buttonRows: [] },
      });
      throw httpError(503);
    });
    state.readDraft.mockRejectedValueOnce(httpError(503));
    const user = await prepareDraft(sale);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText(/operation outcome is unverified/i);
    const command = readPlacementDraftSchedule(state.scope, sale.id)!;
    expect(command.admitted).toBe(false);
    expect(() => assertSalePlacementEditReady(state.scope, sale.id)).toThrow(/pending draft and schedule/);
    expect(state.admitDraft).toHaveBeenCalledTimes(1);
    expect(state.workflow).not.toHaveBeenCalled();
    cleanup();

    state.settings.mockResolvedValue({ placementDraftScheduleEnabled: false });
    state.readDraft.mockResolvedValue(draftReceipt(command.payload as TelegramAdSalePlacementDraftScheduleRequest, "VERIFY"));
    state.checkDraft.mockResolvedValue(draftReceipt(command.payload as TelegramAdSalePlacementDraftScheduleRequest, "SCHEDULED"));
    const refreshed = updated(fixture());
    state.getSale.mockResolvedValue(refreshed);
    const view = setup(sale, undefined, false);
    await screen.findByText(/Telegram scheduling needs verification/);
    expect(readPlacementDraftSchedule(state.scope, sale.id)).toEqual({
      admitted: true, placementId: command.placementId,
      payload: {
        clientCommandId: command.payload.clientCommandId,
        expectedBookedAt: command.payload.expectedBookedAt,
        expectedChannelId: command.payload.expectedChannelId,
        expectedUpdatedAt: command.payload.expectedUpdatedAt,
      },
    });
    expect(state.readDraft).toHaveBeenLastCalledWith(state.scope, sale.id, command.placementId, command.payload.clientCommandId, expect.any(AbortSignal));
    expect(state.settings).toHaveBeenCalledTimes(1);
    expect(state.proof).toHaveBeenCalledTimes(1);
    expect(state.checkDraft).not.toHaveBeenCalled();
    expect(state.admitDraft).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Check scheduling" }));
    await screen.findByText("Scheduling was confirmed for the booked time.");
    const returnButton = await screen.findByRole("button", { name: "Return to deal" });
    expect(state.checkDraft).toHaveBeenCalledExactlyOnceWith(state.scope, sale.id, command.placementId, command.payload.clientCommandId);
    expect(state.admitDraft).toHaveBeenCalledTimes(1);
    expect(state.workflow).not.toHaveBeenCalled();
    await user.click(returnButton);
    await screen.findByRole("button", { name: "Edit placement Synthetic channel" });
    expect(readPlacementDraftSchedule(state.scope, sale.id)).toBeNull();
    expect(view.client.getQueryData(telegramAdSalesKeys.detail(sale.id))).toEqual(refreshed);
    expect(state.proof).toHaveBeenCalledTimes(1);
  });

  it("preserves the legacy path for an eligible save when the flag is absent", async () => {
    const sale = reservedFixture();
    state.settings.mockResolvedValue({});
    state.workflow.mockResolvedValue(sale);
    const user = await prepareDraft(sale);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(state.workflow).toHaveBeenCalledTimes(1));
    expect(state.settings).toHaveBeenCalledExactlyOnceWith(state.scope);
    expect(state.admitDraft).not.toHaveBeenCalled();
    expect(readPlacementDraftSchedule(state.scope, sale.id)).toBeNull();
  });

  it("preserves the legacy path for a changed price mixed with a draft when the flag is enabled", async () => {
    const sale = reservedFixture();
    state.settings.mockResolvedValue({ placementDraftScheduleEnabled: true });
    state.workflow.mockResolvedValue(updated(sale));
    const user = await prepareDraft(sale);
    const price = screen.getByRole("textbox", { name: "Price (UAH)" });
    await user.clear(price);
    await user.type(price, "150");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(state.workflow).toHaveBeenCalledTimes(1));
    expect(state.admitDraft).not.toHaveBeenCalled();
    expect(state.settings).not.toHaveBeenCalled();
    expect(readPlacementDraftSchedule(state.scope, sale.id)).toBeNull();
  });

  it("offers only explicit same-UUID retry after a missing receipt at the same booked revision", async () => {
    const sale = reservedFixture();
    state.settings.mockResolvedValue({ placementDraftScheduleEnabled: true });
    state.admitDraft.mockRejectedValueOnce(httpError(503)).mockImplementation(async (_scope, _sale, _placement, payload) => draftReceipt(payload, "VERIFY"));
    state.readDraft.mockRejectedValue(httpError(404));
    state.getSale.mockResolvedValue(sale);
    const user = await prepareDraft(sale);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByRole("button", { name: "Retry same command" });
    expect(state.admitDraft).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Dismiss obsolete command" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Retry same command" }));
    await screen.findByRole("button", { name: "Check scheduling" });
    expect(state.admitDraft.mock.calls[0]).toEqual(state.admitDraft.mock.calls[1]);
    expect(state.workflow).not.toHaveBeenCalled();
  });
});


describe("saved native publication check",()=>{
  it("checks the original saved placement without a local UUID receipt and reconciles a truthful scoped deal",async()=>{
    const pending=nativePendingSale();const verified=nativeVerifiedSale(pending);
    const {client}=setup(pending);
    state.nativeCheck.mockResolvedValue(nativeProof);state.getSale.mockResolvedValue(verified);
    expect(await screen.findByText("Awaiting Telegram publication verification")).toBeVisible();
    const user=userEvent.setup();
    await user.click(screen.getByRole("button",{name:"Check Telegram publication for Synthetic channel"}));
    expect(state.nativeCheck).toHaveBeenCalledExactlyOnceWith(state.scope,pending.id,pending.placements[0].id);
    expect(await screen.findByText("Post published")).toBeVisible();
    expect(screen.queryByRole("button",{name:"Check Telegram publication for Synthetic channel"})).toBeNull();
    expect(client.getQueryData(telegramAdSalesKeys.scopedDetail(state.scope.workspaceId,state.scope.actorId,pending.id))).toEqual(verified);
    expect(state.publish).not.toHaveBeenCalled();expect(state.reconcilePublished).not.toHaveBeenCalled();
  });
  it("leaves unresolved placement pending when proof is unavailable and never claims deletion",async()=>{
    const pending=nativePendingSale();setup(pending);state.nativeCheck.mockRejectedValue(httpError(409));
    await userEvent.click(await screen.findByRole("button",{name:"Check Telegram publication for Synthetic channel"}));
    expect(await screen.findByText(/No publication or deletion is inferred/)).toBeVisible();
    expect(screen.getByText("Awaiting Telegram publication verification")).toBeVisible();
    expect(screen.queryByText("Post published")).toBeNull();expect(screen.queryByText("Automatically deleted")).toBeNull();
    expect(state.getSale).not.toHaveBeenCalled();expect(state.publish).not.toHaveBeenCalled();
  });
  it("does not offer the manual action before the booked time",async()=>{
    setup(nativePendingSale("2099-01-01T10:00:00.000Z"));
    await screen.findByRole("button",{name:"Edit placement Synthetic channel"});
    expect(screen.queryByRole("button",{name:"Check Telegram publication for Synthetic channel"})).toBeNull();
  });
  it("retains the pending UI if the positive proof receipt cannot be refreshed",async()=>{
    const pending=nativePendingSale();setup(pending);state.nativeCheck.mockResolvedValue(nativeProof);state.getSale.mockRejectedValue(httpError(503));
    await userEvent.click(await screen.findByRole("button",{name:"Check Telegram publication for Synthetic channel"}));
    expect(await screen.findByText(/Verification was accepted, but the saved deal could not be refreshed/)).toBeVisible();
    expect(screen.queryByText("Post published")).toBeNull();
  });
  it("does not reconcile an old actor's late proof into the current account",async()=>{
    const pending=nativePendingSale();const {refresh}=setup(pending);let done!:(v:typeof nativeProof)=>void;
    state.nativeCheck.mockImplementation(()=>new Promise(resolve=>{done=resolve;}));
    await userEvent.click(await screen.findByRole("button",{name:"Check Telegram publication for Synthetic channel"}));
    await waitFor(()=>expect(state.nativeCheck).toHaveBeenCalledOnce());
    await act(async()=>{setScope("actor-other","workspace-a");refresh();done(nativeProof);});
    expect(state.getSale).not.toHaveBeenCalled();expect(screen.queryByText("Post published")).toBeNull();
  });
});


describe("saved multi-placement price batch",()=>{
  const multiple=()=>{const sale=fixture();return {...sale,placements:[sale.placements[0],{...sale.placements[0],id:"placement-qa-2"}]};};
  const receipt=(payload:TelegramAdSalePriceBatchRequest,status:"RUNNING"|"PARTIAL"|"SUCCESS"):TelegramAdSalePriceBatchOperation=>({
    id:"batch-qa",saleId:"sale-qa",clientCommandId:payload.clientCommandId,status,expectedSaleUpdatedAt:expectedUpdatedAt, currentSaleUpdatedAt:status==="RUNNING"?expectedUpdatedAt:resultUpdatedAt,createdAt:expectedUpdatedAt,total:2,completed:status==="RUNNING"?0:2,canCancel:status==="RUNNING",
    items:payload.placements.map((item,i)=>({...item,channelId:"channel-qa",agreedPrice:String(item.agreedPrice),status:status==="RUNNING"?"RUNNING":status==="PARTIAL"&&i===1?"CANCELLED":"SUCCESS",resultUpdatedAt:status==="RUNNING"||status==="PARTIAL"&&i===1?null:resultUpdatedAt,errorCode:null}))
  });
  async function editBoth(){const user=userEvent.setup();for(const [index,price] of ["150","160"].entries()){
    await user.click((await screen.findAllByRole("button",{name:"Edit placement Synthetic channel"}))[index]);const input=screen.getByLabelText("Price (UAH)");await user.clear(input);await user.type(input,price);await user.click(screen.getByRole("button",{name:"Back to deal"}));}
    await user.click(screen.getByRole("button",{name:"Save changes"}));return user;
  }
  it("persists one exact price-only manifest before admission, recovers lost response and keeps partial cancellation results until fresh acknowledgement",async()=>{
    const freshReads=vi.spyOn(apiClient,"withFreshApiReads");
    const sale=multiple();state.settings.mockResolvedValue({placementPriceBatchEnabled:true});let command!:TelegramAdSalePriceBatchRequest;
    state.batchAdmit.mockImplementation(async (scope,id,payload)=>{command=payload;expect(readPlacementPriceBatch(scope,id)).toEqual(payload);throw httpError(503);});state.batchGet.mockRejectedValueOnce(httpError(503));
    const first=setup(sale);await editBoth();await screen.findByText(/price batch outcome is unverified/);
    expect(command).toEqual({clientCommandId:expect.any(String),expectedSaleUpdatedAt:expectedUpdatedAt,placements:[{placementId:"placement-qa",expectedUpdatedAt,agreedPrice:150},{placementId:"placement-qa-2",expectedUpdatedAt,agreedPrice:160}]});
    expect(()=>assertSalePlacementEditReady(state.scope,sale.id)).toThrow(/pending placement price batch/);
    expect(state.workflow).not.toHaveBeenCalled();expect(state.submit).not.toHaveBeenCalled();first.unmount();
    state.batchGet.mockResolvedValue(receipt(command,"RUNNING"));state.batchCancel.mockResolvedValue(receipt(command,"PARTIAL"));const reopened=setup(sale);
    await screen.findByText("0 of 2 items finished");expect(state.batchAdmit).toHaveBeenCalledTimes(1);
    const fresh={...sale,updatedAt:resultUpdatedAt,placements:[{...sale.placements[0],agreedPrice:"150",updatedAt:resultUpdatedAt},sale.placements[1]]};state.proof.mockResolvedValue(fresh);
    await userEvent.click(screen.getByRole("button",{name:"Cancel remaining price changes"}));
    expect(state.batchCancel).toHaveBeenCalledExactlyOnceWith(state.scope,sale.id,command.clientCommandId);
    expect(await screen.findByText("Some prices were saved; other items failed or were cancelled.")).toBeVisible();expect(screen.getByText("SUCCESS",{exact:true})).toBeVisible();expect(screen.getByText("CANCELLED",{exact:true})).toBeVisible();
    const acknowledge=await screen.findByRole("button",{name:"Acknowledge results and return to deal"});
    expect(readPlacementPriceBatch(state.scope,sale.id)).toEqual(command);expect(reopened.client.getQueryData(telegramAdSalesKeys.detail(sale.id))).toEqual(fresh);
    expect(freshReads).toHaveBeenCalledOnce();freshReads.mockRestore();
    await userEvent.click(acknowledge);expect(readPlacementPriceBatch(state.scope,sale.id)).toBeNull();
  });
  it("retains the legacy workflow for multi-price edits with the flag absent",async()=>{
    const sale=multiple();state.workflow.mockResolvedValue({...sale,placements:sale.placements.map((p,i)=>({...p,agreedPrice:["150","160"][i]}))});setup(sale);await editBoth();await waitFor(()=>expect(state.workflow).toHaveBeenCalledOnce());expect(state.batchAdmit).not.toHaveBeenCalled();expect(state.submit).not.toHaveBeenCalled();
  });
  const manifest=()=>({clientCommandId:crypto.randomUUID(),expectedSaleUpdatedAt:expectedUpdatedAt,placements:multiple().placements.map((p,i)=>({placementId:p.id,expectedUpdatedAt:p.updatedAt!,agreedPrice:150+i*10}))});
  function recover(sale=multiple(), scope=state.scope) {
    const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
    state.proof.mockResolvedValue(sale);
    return renderHook(()=>useAdSalesPlacementPriceBatch(scope,sale.id,client),{wrapper:StrictMode});
  }
  it("requires exact 404 plus fresh matching versions and explicit retry with the original UUID",async()=>{
    const sale=multiple(), pending=manifest();
    compareAndStorePlacementPriceBatch(state.scope,sale.id,null,pending);
    state.batchGet.mockRejectedValue(httpError(404));
    state.settings.mockResolvedValue({placementPriceBatchEnabled:true});
    state.batchAdmit.mockResolvedValue(receipt(pending,"RUNNING"));
    const {result}=recover(sale);
    await waitFor(()=>expect(result.current.state.kind).toBe("missing"));
    expect(state.batchAdmit).not.toHaveBeenCalled();
    await act(async()=>result.current.retry());
    await waitFor(()=>expect(result.current.state.kind).toBe("operation"));
    expect(state.batchAdmit).toHaveBeenCalledExactlyOnceWith(state.scope,sale.id,pending);
    expect(state.batchGet).toHaveBeenCalledTimes(2);
    expect(state.proof).toHaveBeenCalledTimes(2);
  });
  it("does not replay an obsolete command and requires two exact 404s before dismissal",async()=>{
    const sale=multiple(), pending=manifest();
    compareAndStorePlacementPriceBatch(state.scope,sale.id,null,pending);
    state.batchGet.mockRejectedValue(httpError(404));
    const {result}=recover({...sale,updatedAt:resultUpdatedAt});
    await waitFor(()=>expect(result.current.state.kind).toBe("obsolete"));
    expect(state.batchGet).toHaveBeenCalledTimes(2);
    expect(result.current.canRetry).toBe(false);
    expect(state.batchAdmit).not.toHaveBeenCalled();
    await act(()=>result.current.finish());
    expect(readPlacementPriceBatch(state.scope,sale.id)).toBeNull();
  });
  it("bounds visible active polling, pauses while hidden and stops after close",async()=>{
    vi.useFakeTimers();
    const visibility=vi.spyOn(document,"visibilityState","get");
    visibility.mockReturnValue("visible");
    try {
      const sale=multiple(), pending=manifest();
      compareAndStorePlacementPriceBatch(state.scope,sale.id,null,pending);
      state.batchGet.mockResolvedValue(receipt(pending,"RUNNING"));
      const view=recover(sale);
      await act(async()=>{});
      expect(state.batchGet).toHaveBeenCalledTimes(1);
      await act(async()=>{visibility.mockReturnValue("hidden");document.dispatchEvent(new Event("visibilitychange"));});
      await act(async()=>{await vi.advanceTimersByTimeAsync(60_000)});
      expect(state.batchGet).toHaveBeenCalledTimes(1);
      await act(async()=>{visibility.mockReturnValue("visible");document.dispatchEvent(new Event("visibilitychange"));});
      for(let i=0;i<24;i++) await act(async()=>{await vi.advanceTimersByTimeAsync(2_500);});
      expect(state.batchGet).toHaveBeenCalledTimes(25);
      await act(async()=>{await vi.advanceTimersByTimeAsync(60_000);});
      expect(state.batchGet).toHaveBeenCalledTimes(25);
      await act(async()=>view.result.current.refresh());
      expect(state.batchGet).toHaveBeenCalledTimes(26);
      view.unmount();
      await act(async()=>{await vi.advanceTimersByTimeAsync(10_000);});
      expect(state.batchGet).toHaveBeenCalledTimes(26);
    } finally {visibility.mockRestore();vi.useRealTimers();}
  });
  it("does not use a late old-actor receipt to refresh the new account or clear its command",async()=>{
    const sale=multiple(), pending=manifest(), oldScope={...state.scope};
    compareAndStorePlacementPriceBatch(oldScope,sale.id,null,pending);
    let finish!:(v:TelegramAdSalePriceBatchOperation)=>void;
    state.batchGet.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
    const old=recover(sale,oldScope);
    await waitFor(()=>expect(state.batchGet).toHaveBeenCalledOnce());
    old.unmount();setScope("actor-other","workspace-a");
    const next=recover(sale);
    await act(async()=>finish(receipt(pending,"SUCCESS")));
    expect(state.proof).not.toHaveBeenCalled();
    expect(state.batchGet).toHaveBeenCalledOnce();
    expect(next.result.current.pending).toBeNull();
    expect(readPlacementPriceBatch(oldScope,sale.id)).toEqual(pending);
  });
  it("fails closed before admission when command persistence fails",async()=>{
    const {result}=recover();
    state.settings.mockResolvedValue({placementPriceBatchEnabled:true});
    const setItem=vi.spyOn(Storage.prototype,"setItem").mockImplementation(()=>{throw new Error("Storage full")});
    try{await act(async()=>{await expect(result.current.submitIfEnabled(()=>{const {expectedSaleUpdatedAt,placements}=manifest();return {expectedSaleUpdatedAt,placements};})).rejects.toThrow("Storage full");});
      expect(state.batchAdmit).not.toHaveBeenCalled();
      expect(state.batchGet).not.toHaveBeenCalled();
    }finally{setItem.mockRestore();}
  });

});
