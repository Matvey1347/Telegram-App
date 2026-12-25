import type { ComponentProps, ReactNode } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { crossPromotionPlanKeys } from "@/lib/features/growth/cross-promotion-plans-api";
import { telegramPublicationScheduleKeys } from "@/lib/query-keys";
import type { CrossPromotionPlanModal } from "./cross-promotion-plan-modal";
import { PromotionCreateWindow } from "./promotion-create-window";

const api = vi.hoisted(() => ({
  channels: vi.fn().mockResolvedValue([{ id: "city", title: "City" }]),
  networks: vi.fn().mockResolvedValue([{ id: "net" }]),
  schedule: vi.fn().mockResolvedValue({ id: "plan-1" }),
  saveDraft: vi.fn().mockResolvedValue({ id: "draft-1" }),
}));
vi.mock("@/lib/api", () => ({
  telegramChannelsApi: { select: api.channels },
  telegramChannelNetworksApi: { listOptions: api.networks },
}));
vi.mock("@/lib/features/growth/cross-promotion-plans-api", () => ({
  crossPromotionPlanKeys: { combined: ["cross-promotion-plans", "combined"] },
  crossPromotionPlansApi: { saveDraft: api.saveDraft },
}));
vi.mock("./use-cross-promotion-schedule-job", () => ({
  useCrossPromotionScheduleJob: () => api.schedule,
  useCrossPromotionRescheduleJob: () => vi.fn(),
}));
vi.mock("@/providers/i18n-provider", () => ({ useOptionalI18n: () => null }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/hooks/use-modal-action", () => ({
  useModalAction: () => ({ pending: false, run: async (action: () => Promise<unknown>) => ({ status: "success", value: await action() }) }),
}));
vi.mock("@/providers/background-modal-provider", () => ({ BackgroundModalMount: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/ui/primitives", () => ({
  Modal: ({ open, title, children, onClose }: { open: boolean; title: string; children: ReactNode; onClose: () => void }) =>
    open ? <div role="dialog" aria-label={title}>{children}<button type="button" onClick={onClose}>Cancel</button></div> : null,
}));
vi.mock("./cross-promotion-create-steps", () => ({
  CrossPromotionKindChoice: ({ onSelect }: { onSelect: (kind: string) => void }) =>
    <button type="button" onClick={() => onSelect("FOLDER")}>Folder</button>,
}));
vi.mock("./cross-promotion-draft-chooser", () => ({
  CrossPromotionDraftChooser: ({ onOpen }: { onOpen: (draftId: string | null) => void }) => <>
    <button type="button" onClick={() => onOpen(null)}>New</button>
    <button type="button" onClick={() => onOpen("draft-7")}>Continue draft</button>
  </>,
}));
vi.mock("./mutual-promotion/mutual-promotion-folder-modals", () => ({
  MutualPromotionFolderModals: ({ flow, onBack }: { flow: { kind: string; initialDraftId?: string | null }; onBack?: () => void }) =>
    <div role="dialog" aria-label={`folder ${flow.kind} ${flow.initialDraftId}`}><button type="button" onClick={onBack}>Back</button></div>,
}));
type PlanProps = ComponentProps<typeof CrossPromotionPlanModal>;
const seen = vi.hoisted(() => ({ props: null as unknown }));
vi.mock("./cross-promotion-plan-modal", () => ({
  CrossPromotionPlanModal: (props: PlanProps) => {
    seen.props = props;
    return props.open ? <div role="dialog" aria-label={`plan ${props.kind}`}><button type="button" onClick={props.onBack}>Back</button></div> : null;
  },
}));

const slot = { channelId: "city", at: "2026-12-22T18:30:00.000Z" };
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
function show(onClose = vi.fn(), queryClient = client()) {
  render(<QueryClientProvider client={queryClient}><PromotionCreateWindow slot={slot} onClose={onClose} /></QueryClientProvider>);
  return onClose;
}
const props = () => seen.props as PlanProps;

describe("«Взаимопиар» over any page", () => {
  beforeEach(() => { for (const mock of Object.values(api)) mock.mockClear(); });

  it("asks for the type first and reads no channels until the promotion window is open", async () => {
    const onClose = show();
    expect(screen.getByRole("dialog", { name: "Promotion type" })).toBeVisible();
    expect(api.channels).not.toHaveBeenCalled();
    expect(api.networks).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("opens the promotion with the channel and time of the free place, and Back returns to the type", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Continue draft" }));
    expect(screen.getByRole("dialog", { name: "plan DIRECT_MUTUAL" })).toBeVisible();
    expect(props()).toMatchObject({ slot, mode: "create", initial: null, initialDraftId: "draft-7" });
    await waitFor(() => expect(props().channels).toEqual([{ id: "city", title: "City" }]));
    await waitFor(() => expect(props().networks).toEqual([{ id: "net" }]));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("dialog", { name: "Promotion type" })).toBeVisible();
  });

  it("opens the folder window for a folder, with its draft", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Folder" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue draft" }));
    expect(await screen.findByRole("dialog", { name: "folder create draft-7" })).toBeVisible();
    expect(api.channels).not.toHaveBeenCalled();
  });

  it("schedules the promotion, refreshes the promotions and the calendar under the window and closes", async () => {
    const queryClient = client();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const onClose = show(vi.fn(), queryClient);
    fireEvent.click(screen.getByRole("button", { name: "New" }));
    const payload = { kind: "DIRECT_MUTUAL", title: "Swap" };
    await act(async () => { await props().onSubmit(payload as never); });
    expect(api.schedule).toHaveBeenCalledExactlyOnceWith(payload);
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    for (const queryKey of [crossPromotionPlanKeys.combined, telegramPublicationScheduleKeys.calendarRoot()])
      expect(invalidate).toHaveBeenCalledWith({ queryKey });
  });

  it("saves a draft of the promotion and closes", async () => {
    const onClose = show();
    fireEvent.click(screen.getByRole("button", { name: "New" }));
    await act(async () => { await props().onSaveDraft({ title: "Swap" }, undefined); });
    expect(api.saveDraft).toHaveBeenCalledExactlyOnceWith("DIRECT_MUTUAL", { title: "Swap" }, undefined);
    expect(onClose).toHaveBeenCalledOnce();
  });
});
