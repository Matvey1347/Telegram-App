import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CrossPromotionPlan } from "@telegram-system/shared";
import { promosApi, telegramChannelNetworksApi, telegramChannelsApi } from "@/lib/api";
import * as sectionTabs from "@/components/layout/v2/section-tabs";
import * as i18nProvider from "@/providers/i18n-provider";
import { crossPromotionPlansApi } from "@/lib/features/growth/cross-promotion-plans-api";
import { mutualPromotionFoldersApi } from "@/lib/features/growth/mutual-promotion-folders-api";
import { CrossPromotionPlansPage } from "./cross-promotion-plans-page";

const address = vi.hoisted(() => ({ params: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => address.params,
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));
const auth = vi.hoisted(() => ({ access: null as null | { isOwner: boolean; permissionKeys: string[] } }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { access: auth.access } }) }));
vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
const pushToast = vi.hoisted(() => vi.fn());
const startOperation = vi.hoisted(() => vi.fn());
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ startOperation, pushToast }),
}));
const scheduleJob = vi.hoisted(() => vi.fn());
const resumeJob = vi.hoisted(() => vi.fn());
const rescheduleJob = vi.hoisted(() => vi.fn());
const publishNowJob = vi.hoisted(() => vi.fn());
const updatePublicationsJob = vi.hoisted(() => vi.fn());
const removalJob = vi.hoisted(() => vi.fn());
vi.mock("./use-cross-promotion-schedule-job", () => ({
  useCrossPromotionScheduleJob: () => scheduleJob,
  useCrossPromotionResumeJob: () => resumeJob,
  useCrossPromotionRescheduleJob: () => rescheduleJob,
  useCrossPromotionPublishNowJob: () => publishNowJob, useCrossPromotionPublishPublicationNowJob: () => vi.fn(),
  useCrossPromotionUpdatePublicationsJob: () => updatePublicationsJob,
  useCrossPromotionRemovalJob: () => removalJob,
}));
const captured = vi.hoisted(() => ({ submit: null as null | ((payload: unknown, workspaceId?: string) => Promise<unknown>), close: null as null | (() => void) }));
const submitted = { title: "Spring", publisherChannelIds: ["mine"] };
vi.mock("./cross-promotion-plan-modal", () => ({
  CrossPromotionPlanModal: ({
    open,
    kind,
    initialDraftId,
    onBack,
    onClose,
    onSubmit,
    onReplaceAndPublishNow,
    onUpdatePublicationInTelegram,
    onApplyPublicationEdits,
  }: {
    open: boolean;
    kind: string;
    initialDraftId?: string | null;
    onBack?: () => void;
    onClose: () => void;
    onSubmit: (payload: unknown, workspaceId?: string) => Promise<unknown>;
    onReplaceAndPublishNow: (payload: unknown) => Promise<unknown>;
    onUpdatePublicationInTelegram: (id: string, payload: unknown) => Promise<unknown>;
    onApplyPublicationEdits: (ids: string[], payload: unknown) => Promise<unknown>;
  }) => {
    if (open) { captured.submit = onSubmit; captured.close = onClose; }
    return (
    <div data-testid="plan-modal" data-open={open} data-kind={kind} data-draft-id={initialDraftId ?? ""}>
      {open && onBack ? <button onClick={onBack}>Back to promotion types</button> : null}
      {open ? <button onClick={() => void onSubmit(submitted).catch(() => undefined)}>Schedule</button> : null}
      {open ? <button onClick={() => void onReplaceAndPublishNow(submitted).catch(() => undefined)}>Replace now</button> : null}
      {open ? <button onClick={() => void onUpdatePublicationInTelegram("pub-1", submitted).catch(() => undefined)}>Update post</button> : null}
      {open ? <button onClick={() => void onApplyPublicationEdits(["pub-1", "pub-2"], { ...submitted, publicationPost: {} }).catch(() => undefined)}>Apply edits</button> : null}
    </div>
    );
  },
}));
vi.mock("./mutual-promotion/mutual-promotion-folder-modals", () => ({
  MutualPromotionFolderModals: ({
    flow,
    onBack,
    onClose,
  }: {
    flow: { kind: string; folderId?: string };
    onBack?: () => void;
    onClose: () => void;
  }) => (
    <div role="dialog">
      {flow.kind === "create" ? "Folder form" : flow.folderId}
      {onBack ? <button onClick={onBack}>Back to promotion types</button> : null}
      <button onClick={onClose}>Close</button>
    </div>
  ),
}));
vi.mock("./promo-form-modal", () => ({
  PromoFormModal: ({ open, title }: { open: boolean; title: string }) => open ? <div role="dialog" aria-label={title} /> : null,
}));
vi.mock("./cross-promotion-plan-card", () => ({
  CrossPromotionPlanCard: ({ plan, onSendToBot, onEdit, onResume, onDelete, onOpenPromo, onDismissPending, onCompletePending }: {
    plan: CrossPromotionPlan;
    onSendToBot: (plan: CrossPromotionPlan) => void;
    onEdit: (plan: CrossPromotionPlan) => void;
    onResume?: (plan: CrossPromotionPlan) => void;
    onDelete?: () => void;
    onOpenPromo: (id: string) => void;
    onDismissPending?: (pending: NonNullable<CrossPromotionPlan["pendingPlacements"]>[number]) => void;
    onCompletePending?: (pending: NonNullable<CrossPromotionPlan["pendingPlacements"]>[number]) => void;
  }) => (
    <>
      <button onClick={() => onSendToBot(plan)} aria-label="Send confirmation to bot">{plan.title}</button>
      <button onClick={() => onEdit(plan)}>Edit {plan.id}</button>
      <button onClick={() => onResume?.(plan)}>Continue {plan.id}</button>
      <button onClick={() => onDelete?.()}>Delete {plan.id}</button>
      {plan.activeJob ? <p>Job {plan.activeJob.id}</p> : null}
      <button onClick={() => onOpenPromo("promo-1")}>Open promo</button>
      {plan.pendingPlacements?.map((pending) => <button key={pending.id} onClick={() => onDismissPending?.(pending)}>Dismiss {pending.id}</button>)}
      {plan.pendingPlacements?.map((pending) => <button key={`complete-${pending.id}`} onClick={() => onCompletePending?.(pending)}>Complete {pending.id}</button>)}
    </>
  ),
}));
const pendingOutcome = vi.hoisted(() => ({ value: "" }));
vi.mock("./pending-publication-modal", () => ({
  PendingPublicationModal: ({ onSubmit }: { onSubmit: (payload: unknown) => Promise<void> }) =>
    <button onClick={() => void onSubmit({ post: { title: "", text: "Ready", imageUrls: [], buttonRows: [] }, placements: [] }).then(() => { pendingOutcome.value = "saved"; }, () => { pendingOutcome.value = "unconfirmed"; })}>Schedule pending</button>,
}));
vi.mock("./pending-partner-modal", () => ({
  PendingPartnerModal: ({ onSubmit, channels }: { onSubmit: (payload: unknown) => Promise<void>; channels: Array<{ title: string }> }) => <>
    <span>{channels.map((channel) => channel.title).join(", ")}</span>
    <button onClick={() => void onSubmit({ post: { title: "Promo", text: "Join https://t.me/+a", imageUrls: [], buttonRows: [] }, placements: [], target: { telegramChannelId: "a", promoId: "promo", inviteLinkId: "link" } })}>Add partner promo</button></>,
}));

describe("CrossPromotionPlansPage query loading", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pendingOutcome.value = "";
    auth.access = { isOwner: true, permissionKeys: [] };
    address.params = new URLSearchParams();
    localStorage.clear();
    vi.spyOn(mutualPromotionFoldersApi, "list").mockResolvedValue({
      items: [],
      statusCounts: { ACTIVE: 0, SCHEDULED: 0, COMPLETED: 0 },
      pagination: {
        page: 1,
        pageSize: 12,
        totalItems: 0,
        totalPages: 1,
        hasNextPage: false,
        hasPreviousPage: false,
      },
    });
    vi.spyOn(crossPromotionPlansApi, "listAll").mockResolvedValue([]);
    vi.spyOn(telegramChannelsApi, "select").mockResolvedValue([]);
    vi.spyOn(telegramChannelNetworksApi, "listOptions").mockResolvedValue([]);
  });

  it("sends the chosen debt and publication to the server and updates the plan", async () => {
    vi.spyOn(sectionTabs, "useIsV2").mockReturnValue(true);
    const pending = { id: "pending-1", side: "MINE" as const, placements: [], createdAt: "2026-09-13T10:00:00.000Z" };
    const plan = { id: "plan-1", title: "Exchange", kind: "DIRECT_MUTUAL", status: "ACTIVE", pendingPlacements: [pending] } as unknown as CrossPromotionPlan;
    vi.mocked(crossPromotionPlansApi.listAll).mockResolvedValueOnce([plan]).mockResolvedValue([{ ...plan, pendingPlacements: [] }]);
    const saved = { ...plan, pendingPlacements: [], publicationPost: { publisherPublications: [{ id: "pending-1", post: { title: "Exchange", text: "Ready", imageUrls: [], buttonRows: [] }, placements: [] }] } } as unknown as CrossPromotionPlan;
    const add = vi.spyOn(crossPromotionPlansApi, "completePending").mockResolvedValue(saved);
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CrossPromotionPlansPage kind="DIRECT_MUTUAL" sectionTabs={null} /></QueryClientProvider>);
    await userEvent.click(await screen.findByRole("button", { name: "Complete pending-1" }));
    await userEvent.click(screen.getByRole("button", { name: "Schedule pending" }));
    await waitFor(() => expect(add).toHaveBeenCalledWith("plan-1", "pending-1", { post: { title: "", text: "Ready", imageUrls: [], buttonRows: [] }, placements: [] }));
    expect(pushToast).toHaveBeenCalledWith("Publication scheduled", "success");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Complete pending-1" })).not.toBeInTheDocument());
  });

  it("sends a partner debt to the server and confirms the post was added", async () => {
    vi.spyOn(sectionTabs, "useIsV2").mockReturnValue(true);
    const pending = { id: "partner-1", side: "PARTNER" as const, placements: [], createdAt: "2026-09-13T10:00:00.000Z" };
    const plan = { id: "plan-1", title: "Exchange", kind: "DIRECT_MUTUAL", status: "ACTIVE", pendingPlacements: [pending] } as unknown as CrossPromotionPlan;
    const target = { telegramChannelId: "a", promoId: "promo", inviteLinkId: "link" };
    const post = { title: "Promo", text: "Join https://t.me/+a", imageUrls: [], buttonRows: [] };
    vi.mocked(crossPromotionPlansApi.listAll).mockResolvedValue([plan]);
    vi.mocked(telegramChannelsApi.select).mockResolvedValue([{ id: "a", title: "Channel a" }] as never);
    const add = vi.spyOn(crossPromotionPlansApi, "completePending").mockResolvedValue({ ...plan, pendingPlacements: [], publicationPost: { partnerPublications: [{ id: pending.id, post, target, placements: [] }] } } as unknown as CrossPromotionPlan);
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CrossPromotionPlansPage kind="DIRECT_MUTUAL" sectionTabs={null} /></QueryClientProvider>);
    await userEvent.click(await screen.findByRole("button", { name: "Complete partner-1" }));
    expect(await screen.findByText("Channel a")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Add partner promo" }));
    await waitFor(() => expect(add).toHaveBeenCalledWith("plan-1", "partner-1", { post, target, placements: [] }));
    expect(pushToast).toHaveBeenCalledWith("Post added", "success");
  });

  it("does not claim the requested post was scheduled when a previous attempt already saved different content", async () => {
    vi.spyOn(sectionTabs, "useIsV2").mockReturnValue(true);
    const pending = { id: "pending-1", side: "MINE" as const, placements: [], createdAt: "2026-09-13T10:00:00.000Z" };
    const plan = { id: "plan-1", title: "Exchange", kind: "DIRECT_MUTUAL", status: "ACTIVE", pendingPlacements: [pending] } as unknown as CrossPromotionPlan;
    vi.mocked(crossPromotionPlansApi.listAll).mockResolvedValue([plan]);
    vi.spyOn(crossPromotionPlansApi, "completePending").mockResolvedValue({ ...plan, pendingPlacements: [], publicationPost: { publisherPublications: [{ id: "pending-1", post: { title: "Exchange", text: "Earlier post", imageUrls: [], buttonRows: [] }, placements: [] }] } } as unknown as CrossPromotionPlan);
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CrossPromotionPlansPage kind="DIRECT_MUTUAL" sectionTabs={null} /></QueryClientProvider>);
    await userEvent.click(await screen.findByRole("button", { name: "Complete pending-1" }));
    await userEvent.click(screen.getByRole("button", { name: "Schedule pending" }));
    await waitFor(() => expect(pushToast).toHaveBeenCalledWith("The saved result differs from the request. Check the promotion.", "info"));
    expect(pushToast).not.toHaveBeenCalledWith("Publication scheduled", "success");
    await waitFor(() => expect(pendingOutcome.value).toBe("unconfirmed"));
  });

  it("confirms before dismissing one pending publication and uses the returned plan", async () => {
    vi.spyOn(sectionTabs, "useIsV2").mockReturnValue(true);
    const pending = { id: "pending-1", side: "PARTNER" as const, placements: [], createdAt: "2026-09-13T10:00:00.000Z" };
    const plan = { id: "plan-1", title: "Exchange", kind: "DIRECT_MUTUAL", status: "ACTIVE", pendingPlacements: [pending] } as unknown as CrossPromotionPlan;
    const updated = { ...plan, pendingPlacements: [] };
    vi.mocked(crossPromotionPlansApi.listAll).mockResolvedValueOnce([plan]).mockResolvedValue([updated]);
    const dismiss = vi.spyOn(crossPromotionPlansApi, "dismissPending").mockResolvedValue(updated);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><CrossPromotionPlansPage kind="DIRECT_MUTUAL" sectionTabs={null} /></QueryClientProvider>);
    await userEvent.click(await screen.findByRole("button", { name: "Dismiss pending-1" }));
    expect(dismiss).not.toHaveBeenCalled();
    expect(screen.getByText(/Exchange · Partner publication 1/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "No longer needed" }));
    await waitFor(() => expect(dismiss).toHaveBeenCalledWith("plan-1", "pending-1", "Publication removed"));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Dismiss pending-1" })).not.toBeInTheDocument());
  });

  it("refreshes the plan if another session has already closed the debt", async () => {
    vi.spyOn(sectionTabs, "useIsV2").mockReturnValue(true);
    const pending = { id: "pending-1", side: "PARTNER" as const, placements: [], createdAt: "2026-09-13T10:00:00.000Z" };
    const plan = { id: "plan-1", title: "Exchange", kind: "DIRECT_MUTUAL", status: "ACTIVE", pendingPlacements: [pending] } as unknown as CrossPromotionPlan;
    vi.mocked(crossPromotionPlansApi.listAll).mockResolvedValueOnce([plan]).mockResolvedValue([{ ...plan, pendingPlacements: [] }]);
    vi.spyOn(crossPromotionPlansApi, "dismissPending").mockRejectedValue(new Error("409"));
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CrossPromotionPlansPage kind="DIRECT_MUTUAL" sectionTabs={null} /></QueryClientProvider>);
    await userEvent.click(await screen.findByRole("button", { name: "Dismiss pending-1" }));
    await userEvent.click(screen.getByRole("button", { name: "No longer needed" }));
    await waitFor(() => expect(crossPromotionPlansApi.listAll).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Dismiss pending-1" })).not.toBeInTheDocument());
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(pushToast).not.toHaveBeenCalledWith("409", "error");
  });

  it.each([
    [true, "ru", "Редактировать промо"],
    [true, "en", "Edit Promo"],
    [false, "ru", "Редактировать промо"],
  ] as const)("shows the promo window title for v2=%s and locale=%s", async (v2, locale, title) => {
    vi.spyOn(sectionTabs, "useIsV2").mockReturnValue(v2);
    vi.spyOn(i18nProvider, "useOptionalI18n").mockReturnValue({
      locale,
      t: (key: string) => key,
      setLocale: async () => {}, ensureNamespaces: async () => {}, hasNamespaces: () => true,
    } as ReturnType<typeof i18nProvider.useOptionalI18n>);
    vi.mocked(crossPromotionPlansApi.listAll).mockResolvedValue([{ id: "plan-1", kind: "DIRECT_MUTUAL", status: "ACTIVE" } as CrossPromotionPlan]);
    vi.spyOn(promosApi, "get").mockResolvedValue({ id: "promo-1" } as Awaited<ReturnType<typeof promosApi.get>>);
    render(<QueryClientProvider client={new QueryClient()}><CrossPromotionPlansPage kind="DIRECT_MUTUAL" sectionTabs={null} /></QueryClientProvider>);
    await userEvent.click(await screen.findByRole("button", { name: "Open promo" }));
    expect(await screen.findByRole("dialog", { name: title })).toBeVisible();
    vi.restoreAllMocks();
  });

  it("opens the own-channels window straight from the \"+\" menu, with Back to the types", async () => {
    address.params = new URLSearchParams("section=mutual-promotion&create-new=own-channels");
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CrossPromotionPlansPage kind="DIRECT_MUTUAL" sectionTabs={null} />
      </QueryClientProvider>,
    );
    const modal = await screen.findByTestId("plan-modal");
    await waitFor(() => expect(modal).toHaveAttribute("data-open", "true"));
    expect(modal).toHaveAttribute("data-kind", "OWN_CHANNELS");
    await userEvent.click(screen.getByRole("button", { name: "Back to promotion types" }));
    expect(modal).toHaveAttribute("data-open", "false");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it.each(["planId=scheduled-plan", "create-new=own-channels", "mode=folders&create=1"])("opens no form for an investor from ?%s", async (search) => {
    auth.access = { isOwner: false, permissionKeys: ["advertising.view"] };
    address.params = new URLSearchParams(search);
    vi.mocked(crossPromotionPlansApi.listAll).mockResolvedValue([{ id: "scheduled-plan", title: "Spring", kind: "DIRECT_MUTUAL", status: "SCHEDULED" } as CrossPromotionPlan]);
    render(<QueryClientProvider client={new QueryClient()}><CrossPromotionPlansPage kind="DIRECT_MUTUAL" sectionTabs={null} /></QueryClientProvider>);
    await userEvent.click(screen.getByRole("tab", { name: /Scheduled/i }));
    expect(await screen.findByText("Spring")).toBeInTheDocument();
    expect(screen.getByTestId("plan-modal")).toHaveAttribute("data-open", "false");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: /promotion/i })).toBeNull();
  });

  it("sends the confirmation from the card action without opening a preview", async () => {
    const plan = { id: "scheduled-plan", kind: "DIRECT_MUTUAL", status: "SCHEDULED" } as CrossPromotionPlan;
    vi.mocked(crossPromotionPlansApi.listAll).mockResolvedValue([plan]);
    const send = vi.spyOn(crossPromotionPlansApi, "sendToBot").mockResolvedValue({ status: "SENT" });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CrossPromotionPlansPage kind="DIRECT_MUTUAL" sectionTabs={null} />
      </QueryClientProvider>,
    );
    await userEvent.click(screen.getByRole("tab", { name: /Scheduled/i }));
    await userEvent.click(await screen.findByRole("button", { name: "Send confirmation to bot" }));
    await waitFor(() => expect(send).toHaveBeenCalledWith(plan.id, expect.anything()));
    expect(screen.queryByRole("dialog", { name: "Preview bot confirmation" })).toBeNull();
  });

  async function openDeleteDialog(plan: CrossPromotionPlan) {
    vi.mocked(crossPromotionPlansApi.listAll).mockResolvedValue([plan]);
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CrossPromotionPlansPage kind="DIRECT_MUTUAL" sectionTabs={null} />
      </QueryClientProvider>,
    );
    await user.click(screen.getByRole("tab", { name: /Scheduled/i }));
    await user.click(await screen.findByRole("button", { name: `Delete ${plan.id}` }));
    return user;
  }

  it("deletes straight from the card, with no confirmation dialog, and reports a refusal by alert", async () => {
    const plan = { id: "p-del", title: "Spring", kind: "DIRECT_MUTUAL", status: "SCHEDULED" } as CrossPromotionPlan;
    removalJob.mockReset().mockRejectedValue(new Error("Telegram refused"));
    await openDeleteDialog(plan);
    await waitFor(() => expect(removalJob).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(pushToast).toHaveBeenCalledWith("Telegram refused", "error"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector("[data-modal-loader]")).toBeNull();
  });

  // 10049: an accepted deletion is still running; the card stays with its job.
  it("keeps the card with the running deletion and says nothing is deleted yet", async () => {
    const plan = { id: "p-del", title: "Spring", kind: "DIRECT_MUTUAL", status: "SCHEDULED" } as CrossPromotionPlan;
    removalJob.mockReset().mockResolvedValue({ id: "job-1", status: "QUEUED" });
    pushToast.mockReset();
    const user = await openDeleteDialog(plan);
    expect(await screen.findByText("Job job-1")).toBeTruthy();
    expect(pushToast).not.toHaveBeenCalled();

    // Asked again once the job has ended: the plan is gone, not refused.
    removalJob.mockResolvedValue({ id: "job-1", status: "SUCCEEDED" });
    await user.click(screen.getByRole("button", { name: "Delete p-del" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Delete p-del" })).toBeNull());
    expect(pushToast).not.toHaveBeenCalled();
  });

  it("Replace now starts a publish-now job, reports a refusal by alert and keeps the form open", async () => {
    const plan = { id: "p-1", title: "Spring", kind: "DIRECT_MUTUAL", status: "SCHEDULED" } as CrossPromotionPlan;
    vi.mocked(crossPromotionPlansApi.listAll).mockResolvedValue([plan]);
    publishNowJob.mockReset().mockRejectedValueOnce(new Error("Telegram refused")).mockResolvedValue({ id: "job-5" });
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CrossPromotionPlansPage kind="DIRECT_MUTUAL" sectionTabs={null} />
      </QueryClientProvider>,
    );
    await user.click(screen.getByRole("tab", { name: /Scheduled/i }));
    await user.click(await screen.findByRole("button", { name: "Edit p-1" }));
    await user.click(screen.getByRole("button", { name: "Replace now" }));
    await waitFor(() => expect(pushToast).toHaveBeenCalledWith("Telegram refused", "error"));
    expect(screen.getByTestId("plan-modal")).toHaveAttribute("data-open", "true");
    await user.click(screen.getByRole("button", { name: "Replace now" }));
    await waitFor(() => expect(publishNowJob).toHaveBeenLastCalledWith("p-1", submitted));
    expect(startOperation).not.toHaveBeenCalled();
  });

  it.each([
    ["Update post", ["pub-1"]],
    ["Apply edits", ["pub-1", "pub-2"]],
  ] as const)("%s starts one job for the partner posts and keeps the form open when refused", async (button, ids) => {
    const plan = { id: "p-1", title: "Spring", kind: "DIRECT_MUTUAL", status: "SCHEDULED", publicationPost: {} } as CrossPromotionPlan;
    vi.mocked(crossPromotionPlansApi.listAll).mockResolvedValue([plan]);
    const details = vi.spyOn(crossPromotionPlansApi, "updateDetails").mockResolvedValue(plan);
    updatePublicationsJob.mockReset().mockRejectedValueOnce(new Error("Telegram refused")).mockResolvedValue({ id: "job-6" });
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CrossPromotionPlansPage kind="DIRECT_MUTUAL" sectionTabs={null} />
      </QueryClientProvider>,
    );
    await user.click(screen.getByRole("tab", { name: /Scheduled/i }));
    await user.click(await screen.findByRole("button", { name: "Edit p-1" }));
    await user.click(screen.getByRole("button", { name: button }));
    await waitFor(() => expect(updatePublicationsJob).toHaveBeenCalledOnce());
    expect(screen.getByTestId("plan-modal")).toHaveAttribute("data-open", "true");

    await user.click(screen.getByRole("button", { name: button }));

    await waitFor(() => expect(updatePublicationsJob).toHaveBeenCalledTimes(2));
    expect(updatePublicationsJob).toHaveBeenLastCalledWith("p-1", [...ids], expect.anything());
    // Details are saved before the job takes the plan: it refuses them later.
    if (button === "Apply edits") expect(details).toHaveBeenCalledTimes(2);
    expect(startOperation).not.toHaveBeenCalled();
  });

  it("Schedule of a saved plan shows the refusal, keeps the form open and sends it again as a job", async () => {
    const plan = { id: "p-1", title: "Spring", kind: "DIRECT_MUTUAL", status: "SCHEDULED" } as CrossPromotionPlan;
    vi.mocked(crossPromotionPlansApi.listAll).mockResolvedValue([plan]);
    rescheduleJob.mockRejectedValueOnce(new Error("Telegram refused")).mockResolvedValue({ id: "job-4" });
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CrossPromotionPlansPage kind="DIRECT_MUTUAL" sectionTabs={null} />
      </QueryClientProvider>,
    );
    await user.click(screen.getByRole("tab", { name: /Scheduled/i }));
    await user.click(await screen.findByRole("button", { name: "Edit p-1" }));
    await user.click(screen.getByRole("button", { name: "Schedule" }));
    await waitFor(() => expect(pushToast).toHaveBeenCalledWith("Telegram refused", "error"));
    expect(screen.getByTestId("plan-modal")).toHaveAttribute("data-open", "true");

    await user.click(screen.getByRole("button", { name: "Schedule" }));

    await waitFor(() => expect(screen.getByTestId("plan-modal")).toHaveAttribute("data-open", "false"));
    expect(rescheduleJob).toHaveBeenCalledTimes(2);
    expect(rescheduleJob).toHaveBeenLastCalledWith("p-1", submitted);
  });

  it("keeps the saved plan identity if its dismissed submission is retried", async () => {
    const draft = { id: "saved-draft", kind: "DIRECT_MUTUAL", status: "DRAFT", title: "Draft" } as CrossPromotionPlan;
    vi.mocked(crossPromotionPlansApi.listAll).mockResolvedValue([draft]);
    rescheduleJob.mockResolvedValue({ id: "job-3" });
    const user = userEvent.setup();
    render(<QueryClientProvider client={new QueryClient()}><CrossPromotionPlansPage kind="DIRECT_MUTUAL" sectionTabs={null} /></QueryClientProvider>);
    await user.click(screen.getByRole("tab", { name: /Draft/i }));
    await user.click(await screen.findByRole("button", { name: "Edit saved-draft" }));
    const retry = captured.submit!;
    captured.close!();
    await waitFor(() => expect(screen.getByTestId("plan-modal")).toHaveAttribute("data-open", "false"));
    await retry(submitted, "workspace-a");
    expect(rescheduleJob).toHaveBeenCalledWith("saved-draft", submitted, "workspace-a");
    expect(scheduleJob).not.toHaveBeenCalled();
  });

  it("hands a new placement to a server job and hands a saved one to the reschedule job", async () => {
    const draft = { id: "saved-draft", kind: "DIRECT_MUTUAL", status: "DRAFT", title: "Draft" } as CrossPromotionPlan;
    vi.mocked(crossPromotionPlansApi.listAll).mockResolvedValue([draft]);
    scheduleJob.mockResolvedValue({ id: "job-1" });
    rescheduleJob.mockResolvedValue({ id: "job-3" });
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CrossPromotionPlansPage kind="DIRECT_MUTUAL" sectionTabs={null} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(crossPromotionPlansApi.listAll).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole("button", { name: "New placement" }));
    await user.click(screen.getByRole("button", { name: "Create new" }));
    await user.click(screen.getByRole("button", { name: "Schedule" }));

    await waitFor(() => expect(screen.getByTestId("plan-modal")).toHaveAttribute("data-open", "false"));
    expect(scheduleJob).toHaveBeenCalledExactlyOnceWith(submitted);
    expect(rescheduleJob).not.toHaveBeenCalled();
    // The list is read again: the new plan appears with its job on the card.
    await waitFor(() => expect(crossPromotionPlansApi.listAll).toHaveBeenCalledTimes(2));

    await user.click(screen.getByRole("tab", { name: /Draft/i }));
    await user.click(await screen.findByRole("button", { name: "Edit saved-draft" }));
    await user.click(screen.getByRole("button", { name: "Schedule" }));

    await waitFor(() => expect(rescheduleJob).toHaveBeenCalledExactlyOnceWith("saved-draft", submitted));
    expect(scheduleJob).toHaveBeenCalledTimes(1);
  });

  it("continues a saved draft as a server job, so closing the page does not stop it", async () => {
    const draft = { id: "saved-draft", kind: "DIRECT_MUTUAL", status: "DRAFT", title: "Draft" } as CrossPromotionPlan;
    vi.mocked(crossPromotionPlansApi.listAll).mockResolvedValue([draft]);
    resumeJob.mockResolvedValue({ id: "job-2" });
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CrossPromotionPlansPage kind="DIRECT_MUTUAL" sectionTabs={null} />
      </QueryClientProvider>,
    );
    await user.click(await screen.findByRole("tab", { name: /Draft/i }));
    await user.click(await screen.findByRole("button", { name: "Continue saved-draft" }));

    await waitFor(() => expect(resumeJob).toHaveBeenCalledExactlyOnceWith("saved-draft"));
    // The list is read again: the card shows the job at work on the plan.
    await waitFor(() => expect(crossPromotionPlansApi.listAll).toHaveBeenCalledTimes(2));
    expect(pushToast).not.toHaveBeenCalled();
  });

  // Until the list is read again the card still offers the button: a second
  // request would be refused as "another job is running".
  it("sends one request for a draft however often the button is pressed meanwhile", async () => {
    const draft = { id: "saved-draft", kind: "DIRECT_MUTUAL", status: "DRAFT", title: "Draft" } as CrossPromotionPlan;
    vi.mocked(crossPromotionPlansApi.listAll).mockResolvedValue([draft]);
    let accept: (job: { id: string }) => void = () => undefined;
    resumeJob.mockReturnValue(new Promise((resolve) => { accept = resolve; }));
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CrossPromotionPlansPage kind="DIRECT_MUTUAL" sectionTabs={null} />
      </QueryClientProvider>,
    );
    await user.click(await screen.findByRole("tab", { name: /Draft/i }));
    const button = await screen.findByRole("button", { name: "Continue saved-draft" });

    await user.click(button);
    await waitFor(() => expect(resumeJob).toHaveBeenCalledTimes(1));
    await user.click(button);
    accept({ id: "job-2" });

    await waitFor(() => expect(crossPromotionPlansApi.listAll).toHaveBeenCalledTimes(2));
    expect(resumeJob).toHaveBeenCalledTimes(1);
  });

  it("tells why the server did not take a saved draft", async () => {
    const draft = { id: "saved-draft", kind: "DIRECT_MUTUAL", status: "DRAFT", title: "Draft" } as CrossPromotionPlan;
    vi.mocked(crossPromotionPlansApi.listAll).mockResolvedValue([draft]);
    resumeJob.mockRejectedValue(new Error("The promotion is being changed right now, try again in a moment"));
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CrossPromotionPlansPage kind="DIRECT_MUTUAL" sectionTabs={null} />
      </QueryClientProvider>,
    );
    await user.click(await screen.findByRole("tab", { name: /Draft/i }));
    await user.click(await screen.findByRole("button", { name: "Continue saved-draft" }));

    await waitFor(() =>
      expect(pushToast).toHaveBeenCalledExactlyOnceWith(
        "The promotion is being changed right now, try again in a moment",
        "error",
      ),
    );
    await waitFor(() => expect(crossPromotionPlansApi.listAll).toHaveBeenCalledTimes(2));
  });

  it("keeps the form open when the server does not accept the job", async () => {
    scheduleJob.mockRejectedValue(new Error("Schedule date must be in the future"));
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CrossPromotionPlansPage kind="DIRECT_MUTUAL" sectionTabs={null} />
      </QueryClientProvider>,
    );
    await user.click(screen.getByRole("button", { name: "New placement" }));
    await user.click(screen.getByRole("button", { name: "Create new" }));
    await user.click(screen.getByRole("button", { name: "Schedule" }));

    await waitFor(() => expect(scheduleJob).toHaveBeenCalledTimes(1));
    // A lost answer may have saved the plan: the list is read again.
    await waitFor(() => expect(crossPromotionPlansApi.listAll).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId("plan-modal")).toHaveAttribute("data-open", "true");
  });

  it("waits to fetch channel and network catalogs until a plan editor opens", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={queryClient}>
        <CrossPromotionPlansPage kind="DIRECT_MUTUAL" sectionTabs={null} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(crossPromotionPlansApi.listAll).toHaveBeenCalled());

    expect(telegramChannelsApi.select).not.toHaveBeenCalled();
    expect(telegramChannelNetworksApi.listOptions).not.toHaveBeenCalled();
    expect(screen.getByTestId("plan-modal")).toHaveAttribute("data-open", "false");

    await user.click(screen.getByRole("button", { name: "New placement" }));
    expect(screen.getByRole("dialog", { name: "Promotion type" })).toBeVisible();
    expect(telegramChannelsApi.select).not.toHaveBeenCalled();
    expect(telegramChannelNetworksApi.listOptions).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Mutual promotion" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Create new" }));
    await waitFor(() => {
      expect(telegramChannelsApi.select).toHaveBeenCalledTimes(1);
      expect(telegramChannelNetworksApi.listOptions).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByTestId("plan-modal")).toHaveAttribute("data-open", "true");
    queryClient.clear();
  });
  it("opens folders over the combined list and switches creation types in place", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const originalUrl = window.location.href;
    vi.mocked(mutualPromotionFoldersApi.list).mockImplementation(async (params) => ({
      items:
        params?.status === "ACTIVE"
          ? [
              {
                id: "folder-1",
                title: "Fall campaign",
                titleTemplate: null,
                status: "ACTIVE",
                startsAt: "2026-11-21T10:00:00Z",
                endsAt: "2026-11-22T10:00:00Z",
                notes: null,
                participantCount: 0,
                publisherCount: 0,
                paidCount: 0,
                postCount: 0,
                channels: [],
                createdAt: "2026-11-20T10:00:00Z",
                updatedAt: "2026-11-20T10:00:00Z",
              },
            ]
          : [],
      statusCounts: { ACTIVE: 1, SCHEDULED: 2, COMPLETED: 3 },
      pagination: {
        page: 1,
        pageSize: 12,
        totalItems: 1,
        totalPages: 1,
        hasNextPage: false,
        hasPreviousPage: false,
      },
    }));
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={client}>
        <CrossPromotionPlansPage kind="DIRECT_MUTUAL" sectionTabs={null} />
      </QueryClientProvider>,
    );
    await user.click(await screen.findByRole("button", { name: "Open folder Fall campaign" }));
    expect(await screen.findByRole("dialog")).toHaveTextContent("folder-1");
    expect(screen.getByRole("heading", { name: "Mutual promotion" })).toBeVisible();
    expect(window.location.href).toBe(originalUrl);
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "New placement" }));
    expect(screen.getByRole("button", { name: "Mutual promotion" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Create new" }));
    expect(screen.getByTestId("plan-modal")).toHaveAttribute("data-kind", "DIRECT_MUTUAL");
    expect(screen.queryByRole("button", { name: "Folder" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Back to promotion types" }));
    await user.click(screen.getByRole("button", { name: "Folder" }));
    expect(screen.getByRole("button", { name: "Folder" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Create new" }));
    expect(await screen.findByText("Folder form")).toBeVisible();
    expect(screen.queryByRole("button", { name: "My channels" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Back to promotion types" }));
    await user.click(screen.getByRole("button", { name: "My channels" }));
    await user.click(screen.getByRole("button", { name: "Create new" }));
    expect(screen.queryByRole("dialog", { name: "Promotion type" })).not.toBeInTheDocument();
    expect(screen.getByTestId("plan-modal")).toHaveAttribute("data-kind", "OWN_CHANNELS");
    expect(screen.getByTestId("plan-modal")).toHaveAttribute("data-open", "true");
    expect(window.location.href).toBe(originalUrl);
    await user.click(screen.getByRole("tab", { name: "Scheduled 2" }));
    await waitFor(() =>
      expect(mutualPromotionFoldersApi.list).toHaveBeenCalledWith({ page: 1, pageSize: 12, status: "SCHEDULED" }),
    );
  });
  it("renders a recent placement while completed folders load, then orders both by closing date", async () => {
    const folder = {
      id: "older", title: "Older folder", titleTemplate: null, status: "COMPLETED" as const,
      startsAt: "2026-11-20T10:00:00Z", endsAt: "2026-11-25T10:00:00Z",
      closedAt: "2026-11-25T10:00:00Z", notes: null, participantCount: 0,
      publisherCount: 0, paidCount: 0, postCount: 0, channels: [],
      createdAt: "2026-11-20T10:00:00Z", updatedAt: "2026-11-29T10:00:00Z",
    };
    const resolvePage = vi.fn<(page: number) => void>();
    vi.mocked(mutualPromotionFoldersApi.list).mockImplementation((params) => new Promise((resolve) => {
      const page = params?.page ?? 1;
      const complete = () => resolve({
        items: params?.status === "COMPLETED" ? [page === 1 ? folder : {
          ...folder, id: "previous", title: "Previous folder", closedAt: "2026-11-24T10:00:00Z",
        }] : [],
        statusCounts: { ACTIVE: 0, SCHEDULED: 0, COMPLETED: 2 },
        pagination: {
          page, pageSize: 12, totalItems: 2, totalPages: 2,
          hasNextPage: page === 1, hasPreviousPage: page === 2,
        },
      });
      if (params?.status !== "COMPLETED") complete();
      else resolvePage.mockImplementation(complete);
    }));
    vi.mocked(crossPromotionPlansApi.listAll).mockResolvedValue([{
      id: "recent", title: "Recent placement", status: "COMPLETED", trackingEndsAt: "2026-11-26T10:00:00Z",
    } as CrossPromotionPlan]);
    render(<QueryClientProvider client={new QueryClient()}>
      <CrossPromotionPlansPage kind="DIRECT_MUTUAL" sectionTabs={null} />
    </QueryClientProvider>);
    const user = userEvent.setup();
    await user.click(screen.getByRole("tab", { name: /Completed/ }));
    const placement = await screen.findByText("Recent placement");
    expect(screen.queryByRole("button", { name: "Open folder Older folder" })).toBeNull();
    resolvePage(1);
    const older = await screen.findByRole("button", { name: "Open folder Older folder" });
    expect(placement.compareDocumentPosition(older) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Load more folders" }));
    expect(mutualPromotionFoldersApi.list).toHaveBeenLastCalledWith({ status: "COMPLETED", page: 2, pageSize: 12 });
    resolvePage(2);
    expect(await screen.findByRole("button", { name: "Open folder Previous folder" })).toBeVisible();
    expect(older).toBeVisible();
  });

  it("shows draft inboxes before opening a form and resumes the selected draft by ID", async () => {
    const publishedAt = "2026-11-01T09:00:00.000Z";
    for (const [key, title] of [
      ["ads:cross-promotion:DIRECT_MUTUAL:draft:default", "Exchange draft"],
      ["ads:cross-promotion:OWN_CHANNELS:draft:default", "Own channels draft"],
      ["mutual-promotion-folder:draft:default", "Folder draft"],
    ]) {
      localStorage.setItem(key, JSON.stringify({ version: 3, drafts: [{
        id: title,
        schemaVersion: 1,
        createdAt: publishedAt,
        updatedAt: publishedAt,
        form: { title, publisherIds: [], participants: [], post: { text: "", imageUrls: [] } },
      }] }));
    }
    const user = userEvent.setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}>
      <CrossPromotionPlansPage kind="DIRECT_MUTUAL" sectionTabs={null} />
    </QueryClientProvider>);
    await user.click(screen.getByRole("button", { name: "New placement" }));
    expect(screen.getByText("Exchange draft")).toBeVisible();
    expect(screen.queryByText("Own channels draft")).not.toBeInTheDocument();
    expect(screen.getByTestId("plan-modal")).toHaveAttribute("data-open", "false");

    await user.click(screen.getByRole("button", { name: "Folder" }));
    expect(screen.getByText("Folder draft")).toBeVisible();
    expect(screen.queryByText("Exchange draft")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "My channels" }));
    await user.click(screen.getByRole("button", { name: "Continue draft Own channels draft" }));
    expect(screen.getByTestId("plan-modal")).toHaveAttribute("data-draft-id", "Own channels draft");

    await user.click(screen.getByRole("button", { name: "Back to promotion types" }));
    expect(screen.getByText("Own channels draft")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Delete draft Own channels draft" }));
    expect(screen.queryByText("Saved drafts")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create new" })).toBeVisible();
  });

});
