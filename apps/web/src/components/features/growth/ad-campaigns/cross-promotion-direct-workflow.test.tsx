import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CrossPromotionDirectOperation,
  CrossPromotionPlanKind,
} from "@telegram-system/shared";
import {
  accountApi,
  authApi,
  telegramAdSalesApi,
  telegramChannelNetworksApi,
  telegramChannelsApi,
  telegramSystemBotApi,
} from "@/lib/api";
import { crossPromotionDirectOperationsApi } from "@/lib/features/growth/cross-promotion-direct-operations-api";
import {
  crossPromotionPlanKeys,
  crossPromotionPlansApi,
} from "@/lib/features/growth/cross-promotion-plans-api";
import { mutualPromotionFoldersApi } from "@/lib/features/growth/mutual-promotion-folders-api";
import {
  clearAccessToken,
  getAccessToken,
  getAccessTokenSubject,
  setAccessToken,
} from "@/lib/features/identity/auth";
import { accountKeys, telegramPublicationScheduleKeys } from "@/lib/query-keys";
import {
  readWorkspaceModalDrafts,
  writeWorkspaceModalDraft,
} from "@/lib/workspace-modal-drafts";
import { AppShellWorkspaceContext } from "@/providers/app-shell-workspace";
import { renderWithI18n } from "@/test/render-with-i18n";
import {
  emptyCrossPromotionPost,
  normalizeCrossPromotionModalDraft,
} from "./cross-promotion-plan-draft";
import { CrossPromotionPlansPage } from "./cross-promotion-plans-page";
import {
  CrossPromotionDirectHistoryControl,
  type DirectPromotionHistorySelection,
} from "./cross-promotion-direct-history";
import { promotionDraftNamespace } from "./promotion-draft-namespace";

vi.mock("next/navigation", () => ({
  usePathname: () => "/ad-campaigns/mutual-promotion",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({
    startOperation: () => ({
      update: vi.fn(),
      succeed: vi.fn(),
      fail: vi.fn(),
    }),
    pushToast: vi.fn(),
  }),
}));
vi.mock("./ads-header-actions", () => ({
  AdsHeaderActions: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));
vi.mock("./promo-form-modal", () => ({ PromoFormModal: () => null }));
vi.mock("./cross-promotion-plan-view", () => ({
  CrossPromotionPlanView: ({
    open,
    state,
    onSubmit,
    saving,
    loading,
  }: {
    open: boolean;
    state: { title: string; error: string };
    onSubmit: () => void;
    saving: boolean;
    loading: boolean;
  }) =>
    !open ? null : loading ? (
      <p role="status">Loading promotion editor</p>
    ) : (
      <section>
        <h2>{state.title}</h2>
        {state.error ? <p role="alert">{state.error}</p> : null}
        <button type="button" disabled={saving} onClick={onSubmit}>
          Submit promotion
        </button>
      </section>
    ),
}));

const scope = { workspaceId: "workspace-1", actorId: "actor-1" };
const title = "Winter placement";
const receipt = { id: "operation-1", planId: "plan-1" };
const createdAt = "2026-12-06T09:00:00Z";
const slotOne = "2030-01-08T09:17:00.000Z";
const slotTwo = "2030-01-09T14:43:00.000Z";
const verification: CrossPromotionDirectOperation = {
  ...receipt,
  status: "VERIFY",
  title,
  createdAt,
  total: 2,
  scheduled: 1,
  stages: [
    {
      publicationId: "publisher-1",
      telegramChannelId: "channel-1",
      channelTitle: "North",
      bookedAt: slotOne,
      phase: "SCHEDULED",
      errorCode: null,
      publishedAt: null,
    },
    {
      publicationId: "publisher-1",
      telegramChannelId: "channel-2",
      channelTitle: "South",
      bookedAt: slotTwo,
      phase: "VERIFY",
      errorCode: "VERIFY_SAVED_EVIDENCE",
      publishedAt: null,
    },
  ],
};

function signIn(actorId: string) {
  setAccessToken(
    `fixture.${btoa(JSON.stringify({ sub: actorId })).replace(/=+$/, "")}.unsigned`,
  );
}

function draftConfig(kind: CrossPromotionPlanKind) {
  return {
    namespace: promotionDraftNamespace(kind),
    workspaceId: scope.workspaceId,
    schemaVersion: 1,
    normalize: normalizeCrossPromotionModalDraft,
  };
}

function writeDraft(kind: CrossPromotionPlanKind) {
  const commandId = crypto.randomUUID();
  writeWorkspaceModalDraft(localStorage, draftConfig(kind), {
    id: commandId,
    createdAt,
    updatedAt: createdAt,
    schemaVersion: 1,
    form: {
      iconId: null,
      title,
      publisherIds: ["channel-1", "channel-2"],
      partnerIds: [],
      publisherMode: "channels",
      publisherNetworkId: "",
      targets:
        kind === "OWN_CHANNELS"
          ? [
              {
                telegramChannelId: "target-1",
                promoId: "",
                inviteLinkId: "",
                publisherInviteLinks: {
                  "channel-1": { id: "link-1", url: "https://t.me/+Fixture_1" },
                  "channel-2": { id: "link-2", url: "https://t.me/+Fixture_2" },
                },
              },
            ]
          : [],
      post: { ...emptyCrossPromotionPost(), text: "Promotion text" },
      date: "2030-01-08",
      time: "09:00",
      publisherSettings: {
        times: { "channel-1": "09:17", "channel-2": "14:43" },
        dates: { "channel-2": "2030-01-09" },
        formatIds: {},
      },
      partnerSettings: { times: {}, formatIds: {} },
      outboundMode: "CUSTOM",
      outboundPost: emptyCrossPromotionPost(),
      importedChannels: [],
    },
  });
  return commandId;
}

function renderWorkspace(selection?: DirectPromotionHistorySelection | null) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(accountKeys.shell(), { id: scope.actorId });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const content = (
    workspaceId: string,
    entry?: DirectPromotionHistorySelection | null,
  ) => (
    <QueryClientProvider client={client}>
      <AppShellWorkspaceContext.Provider
        value={{
          workspaceId,
          availableWorkspaces: [],
          onSwitchWorkspace: async () => {},
        }}
      >
        {entry === undefined ? (
          <CrossPromotionPlansPage kind="DIRECT_MUTUAL" sectionTabs={null} />
        ) : (
          <CrossPromotionDirectHistoryControl
            selection={entry}
            onClose={vi.fn()}
          />
        )}
      </AppShellWorkspaceContext.Provider>
    </QueryClientProvider>
  );
  const view = renderWithI18n(content(scope.workspaceId, selection));
  return {
    ...view,
    client,
    invalidate,
    show: (
      workspaceId: string,
      entry: DirectPromotionHistorySelection | null,
    ) => view.rerender(content(workspaceId, entry)),
  };
}

async function submitSavedDraft(
  kind: CrossPromotionPlanKind = "DIRECT_MUTUAL",
) {
  fireEvent.click(screen.getByRole("button", { name: "New placement" }));
  if (kind === "OWN_CHANNELS")
    fireEvent.click(screen.getByRole("button", { name: "Own channels" }));
  fireEvent.click(
    await screen.findByRole("button", { name: `Continue draft ${title}` }),
  );
  await screen.findByRole("heading", { name: title });
  fireEvent.click(screen.getByRole("button", { name: "Submit promotion" }));
}

describe("Direct VP scheduling from the placements page", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("selected-workspace-id", scope.workspaceId);
    signIn(scope.actorId);
    vi.spyOn(accountApi, "shell").mockImplementation(
      async () =>
        ({
          id: getAccessTokenSubject(getAccessToken()) ?? scope.actorId,
        }) as Awaited<ReturnType<typeof accountApi.shell>>,
    );
    vi.spyOn(authApi, "me").mockResolvedValue({
      workspace: { id: scope.workspaceId, timezone: "UTC" },
    } as Awaited<ReturnType<typeof authApi.me>>);
    vi.spyOn(telegramSystemBotApi, "connection").mockResolvedValue({
      connected: false,
    } as Awaited<ReturnType<typeof telegramSystemBotApi.connection>>);
    vi.spyOn(telegramAdSalesApi, "listProductsByChannels").mockResolvedValue(
      {},
    );
    vi.spyOn(telegramChannelsApi, "select").mockResolvedValue([]);
    vi.spyOn(telegramChannelNetworksApi, "listOptions").mockResolvedValue([]);
    vi.spyOn(crossPromotionPlansApi, "listAll").mockResolvedValue([]);
    vi.spyOn(crossPromotionPlansApi, "createAndSchedule");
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
    vi.spyOn(crossPromotionDirectOperationsApi, "history").mockResolvedValue(
      [],
    );
    vi.spyOn(crossPromotionDirectOperationsApi, "detail").mockResolvedValue(
      verification,
    );
    vi.spyOn(crossPromotionDirectOperationsApi, "start").mockResolvedValue(
      receipt,
    );
    vi.spyOn(crossPromotionDirectOperationsApi, "check");
  });
  afterEach(() => {
    clearAccessToken();
    vi.restoreAllMocks();
  });

  it("shows loading until the canonical draft has initialized", async () => {
    let resolve!: (value: Awaited<ReturnType<typeof authApi.me>>) => void;
    vi.mocked(authApi.me).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    renderWorkspace();
    fireEvent.click(screen.getByRole("button", { name: "New placement" }));
    fireEvent.click(screen.getByRole("button", { name: "Create new" }));
    expect(await screen.findByText("Loading promotion editor")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Submit promotion" }),
    ).not.toBeInTheDocument();
    await act(async () => {
      resolve({
        workspace: { id: scope.workspaceId, timezone: "UTC" },
      } as Awaited<ReturnType<typeof authApi.me>>);
    });
    expect(
      await screen.findByRole("button", { name: "Submit promotion" }),
    ).toBeVisible();
  });

  it("uses the same canonical draft UUID and exact slot instants after losing a reply and reloading", async () => {
    const commandId = writeDraft("DIRECT_MUTUAL");
    vi.mocked(crossPromotionDirectOperationsApi.start).mockRejectedValueOnce(
      new Error("Connection interrupted"),
    );
    const first = renderWorkspace();
    expect(crossPromotionDirectOperationsApi.history).not.toHaveBeenCalled();
    await submitSavedDraft();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not confirm the scheduling request",
    );
    expect(
      readWorkspaceModalDrafts(localStorage, draftConfig("DIRECT_MUTUAL"))[0]
        ?.id,
    ).toBe(commandId);
    first.unmount();

    vi.mocked(crossPromotionDirectOperationsApi.history).mockResolvedValue([
      verification,
    ]);
    renderWorkspace();
    fireEvent.click(screen.getByRole("button", { name: "Scheduling history" }));
    const history = await screen.findByRole("dialog", {
      name: "Scheduling history",
    });
    expect(
      await within(history).findByText(
        "Needs verification · 1 of 2 slots scheduled",
      ),
    ).toBeVisible();
    expect(crossPromotionDirectOperationsApi.start).toHaveBeenCalledOnce();
    fireEvent.click(
      within(history).getByRole("button", { name: "Close dialog" }),
    );

    await submitSavedDraft();
    const reopened = await screen.findByRole("dialog", {
      name: "Scheduling history",
    });
    expect(await within(reopened).findByText("North")).toBeVisible();
    const attempts = vi.mocked(crossPromotionDirectOperationsApi.start).mock
      .calls;
    expect(attempts).toHaveLength(2);
    expect(attempts[1]).toEqual(attempts[0]);
    expect(attempts[0]).toEqual([
      scope,
      {
        clientCommandId: commandId,
        plan: expect.objectContaining({
          kind: "DIRECT_MUTUAL",
          scheduledAt: slotOne,
          publicationPost: expect.objectContaining({
            publisherPlacements: [
              expect.objectContaining({
                telegramChannelId: "channel-1",
                scheduledAt: slotOne,
              }),
              expect.objectContaining({
                telegramChannelId: "channel-2",
                scheduledAt: slotTwo,
              }),
            ],
          }),
        }),
      },
    ]);
    expect(crossPromotionPlansApi.createAndSchedule).not.toHaveBeenCalled();
    expect(
      readWorkspaceModalDrafts(localStorage, draftConfig("DIRECT_MUTUAL")),
    ).toEqual([]);
  });

  it("polls only the visible active detail and checks partial verification without resending", async () => {
    const queued = { ...verification, status: "PROCESSING" as const };
    const complete: CrossPromotionDirectOperation = {
      ...verification,
      status: "SCHEDULED",
      scheduled: 2,
      stages: verification.stages.map((slot) => ({
        ...slot,
        phase: "SCHEDULED",
        errorCode: null,
      })),
    };
    vi.mocked(crossPromotionDirectOperationsApi.history).mockResolvedValue([
      queued,
    ]);
    vi.mocked(crossPromotionDirectOperationsApi.detail)
      .mockResolvedValueOnce(queued)
      .mockResolvedValueOnce(queued);
    vi.mocked(crossPromotionDirectOperationsApi.check).mockResolvedValue(
      complete,
    );
    vi.useFakeTimers();
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("visible");
    try {
      const view = renderWorkspace({ scope, operationId: receipt.id });
      await act(async () => vi.advanceTimersByTimeAsync(1));
      expect(
        screen.getByText("Scheduling · 1 of 2 slots scheduled"),
      ).toBeVisible();
      await act(async () => vi.advanceTimersByTimeAsync(2505));
      expect(crossPromotionDirectOperationsApi.detail).toHaveBeenCalledTimes(2);
      visibility.mockReturnValue("hidden");
      fireEvent(document, new Event("visibilitychange"));
      await act(async () => vi.advanceTimersByTimeAsync(10000));
      expect(crossPromotionDirectOperationsApi.detail).toHaveBeenCalledTimes(2);
      visibility.mockReturnValue("visible");
      fireEvent(document, new Event("visibilitychange"));
      await act(async () => vi.advanceTimersByTimeAsync(2505));
      expect(
        screen.getByText("Needs verification · 1 of 2 slots scheduled"),
      ).toBeVisible();
      expect(
        screen.getByText("North").parentElement?.querySelector("time"),
      ).toHaveAttribute("datetime", slotOne);
      expect(
        screen.getByText("South").parentElement?.querySelector("time"),
      ).toHaveAttribute("datetime", slotTwo);
      const reads = vi.mocked(crossPromotionDirectOperationsApi.detail).mock
        .calls.length;
      await act(async () => vi.advanceTimersByTimeAsync(10000));
      expect(crossPromotionDirectOperationsApi.detail).toHaveBeenCalledTimes(
        reads,
      );

      fireEvent.click(
        screen.getByRole("button", { name: "Check saved status" }),
      );
      await act(async () => vi.advanceTimersByTimeAsync(1));
      expect(
        screen.getByText("Scheduled · 2 of 2 slots scheduled"),
      ).toBeVisible();
      expect(
        crossPromotionDirectOperationsApi.check,
      ).toHaveBeenCalledExactlyOnceWith(scope, receipt.id);
      expect(crossPromotionDirectOperationsApi.start).not.toHaveBeenCalled();
      await act(async () => vi.advanceTimersByTimeAsync(120_000));
      expect(crossPromotionDirectOperationsApi.detail).toHaveBeenCalledTimes(
        reads,
      );
      expect(view.invalidate).toHaveBeenCalledWith({
        queryKey: crossPromotionPlanKeys.combined,
        exact: true,
      });
      expect(view.invalidate).toHaveBeenCalledWith({
        queryKey: telegramPublicationScheduleKeys.calendarRoot(),
      });
    } finally {
      visibility.mockRestore();
      vi.useRealTimers();
    }
  });

  it("does not display a late detail from the previous actor or selected workspace", async () => {
    let resolve!: (value: CrossPromotionDirectOperation) => void;
    vi.mocked(crossPromotionDirectOperationsApi.detail).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const selection = { scope, operationId: receipt.id };
    const view = renderWorkspace(selection);
    await waitFor(() =>
      expect(crossPromotionDirectOperationsApi.detail).toHaveBeenCalledOnce(),
    );
    await act(async () => {
      signIn("actor-2");
      resolve(verification);
    });
    expect(
      screen.queryByRole("dialog", { name: "Scheduling history" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(title)).not.toBeInTheDocument();

    await waitFor(() => {
      expect(view.client.getQueryData(accountKeys.shell())).toMatchObject({
        id: "actor-2",
      });
      expect(accountApi.shell).toHaveBeenCalledOnce();
    });
    localStorage.setItem("selected-workspace-id", "workspace-2");
    view.show("workspace-2", selection);
    fireEvent.click(screen.getByRole("button", { name: "Scheduling history" }));
    expect(
      await screen.findByText("No direct promotion scheduling requests yet."),
    ).toBeVisible();
    expect(crossPromotionDirectOperationsApi.history).toHaveBeenLastCalledWith(
      {
        workspaceId: "workspace-2",
        actorId: "actor-2",
      },
      expect.any(AbortSignal),
    );
    expect(crossPromotionDirectOperationsApi.detail).toHaveBeenCalledOnce();
  });

  it("keeps new own-channel placements on the existing schedule stream", async () => {
    writeDraft("OWN_CHANNELS");
    vi.mocked(crossPromotionPlansApi.createAndSchedule).mockResolvedValue({
      id: receipt.planId,
    } as Awaited<ReturnType<typeof crossPromotionPlansApi.createAndSchedule>>);
    renderWorkspace();
    await submitSavedDraft("OWN_CHANNELS");
    await waitFor(() =>
      expect(crossPromotionPlansApi.createAndSchedule).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "OWN_CHANNELS" }),
        expect.any(Function),
      ),
    );
    expect(crossPromotionDirectOperationsApi.start).not.toHaveBeenCalled();
  });
});
