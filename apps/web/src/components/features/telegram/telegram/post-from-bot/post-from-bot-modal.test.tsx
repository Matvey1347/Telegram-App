import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  TelegramPostBatch,
  TelegramPostBatchDispatchReceipt,
} from "@telegram-system/shared";
import { TestI18nProvider } from "@/test/render-with-i18n";
import { PostFromBotModal } from "./post-from-bot-modal";
import { AppShellWorkspaceContext } from "@/providers/app-shell-workspace";
import { accountKeys } from "@/lib/query-keys";
import {
  getAccessToken,
  getAccessTokenSubject,
  setAccessToken,
} from "@/lib/features/identity/auth";

const scope = { workspaceId: "workspace-1", actorId: "actor-1" };
function signIn(actorId: string) {
  setAccessToken(
    `fixture.${btoa(JSON.stringify({ sub: actorId })).replace(/=+$/, "")}.unsigned`,
  );
}
const draftKey = `telegram-post-batches:draft:${scope.actorId}:${scope.workspaceId}`;
const botTargetKey = `post-from-bot-import-target:${scope.workspaceId}:${scope.actorId}`;

const apiMocks = vi.hoisted(() => ({
  connection: vi.fn(),
  networks: vi.fn().mockResolvedValue([]),
  list: vi.fn(),
  detail: vi.fn(),
  admitDispatch: vi.fn(),
  dispatchHistory: vi.fn(),
  shell: vi.fn(),
  prepareImport: vi.fn().mockResolvedValue({ workflowId: "workflow-1" }),
  importResult: vi.fn().mockResolvedValue({ ready: false }),
  flowOptions: null as null | {
    onImported: (drafts: never[]) => void;
  },
  startImport: vi.fn(),
  importStatus: "idle" as "idle" | "waiting",
}));

vi.mock("@/lib/api", () => ({
  accountApi: { shell: apiMocks.shell },
  telegramChannelNetworksApi: { list: apiMocks.networks },
  telegramSystemBotApi: { connection: apiMocks.connection },
}));

vi.mock("@/lib/features/telegram/telegram-post-batches-api", () => ({
  telegramPostBatchesApi: apiMocks,
}));

vi.mock("@/hooks/use-telegram-system-bot-post-flow", () => ({
  useTelegramSystemBotPostFlow: (options: never) => {
    apiMocks.flowOptions = options;
    return {
      importStatus: apiMocks.importStatus,
      terminalStatus: null,
      error: "",
      checkImport: vi.fn(),
      startImport: apiMocks.startImport,
    };
  },
}));

vi.mock("./post-batch-editor", () => ({
  PostBatchEditor: ({
    batch,
    onDispatch,
    onDraftChange,
    onImportPostFromBot,
    onImportPostsFromBot,
    botImportingPostId,
    initialSelectedPostId,
  }: {
    batch: TelegramPostBatch;
    onDispatch: (batch: TelegramPostBatch) => Promise<void>;
    onDraftChange?: (batch: TelegramPostBatch) => void;
    onImportPostFromBot?: (postId: string, expectedVersion: number) => void;
    onImportPostsFromBot?: (postIds: string[], expectedVersion: number) => void;
    botImportingPostId?: string | null;
    initialSelectedPostId?: string | null;
  }) => (
    <div>
      <span>Editor: {batch.title}</span>
      <span>First post: {batch.posts[0]?.text}</span>
      <span>Posts: {batch.posts.map((post) => post.text).join(" | ")}</span>
      <span>Importing: {botImportingPostId}</span>
      <span>Selected after import: {initialSelectedPostId}</span>
      <button
        type="button"
        onClick={() =>
          onDraftChange?.({ ...batch, title: "Locally saved campaign" })
        }
      >
        Edit local title
      </button>
      <button
        type="button"
        onClick={() =>
          onDraftChange?.({ ...batch, title: "Mass publication · 2030-01-01" })
        }
      >
        Reset local title
      </button>
      <button
        type="button"
        onClick={() =>
          onDraftChange?.({ ...batch, title: "Changed after uncertainty" })
        }
      >
        Change title after attempt
      </button>
      <button
        type="button"
        onClick={() =>
          onImportPostFromBot?.(batch.posts[0]?.id ?? "", batch.version)
        }
      >
        Import first post
      </button>
      <button
        type="button"
        onClick={() =>
          onImportPostsFromBot?.(
            batch.posts.map((post) => post.id),
            batch.version,
          )
        }
      >
        Import multiple posts
      </button>
      <button
        type="button"
        onClick={() => void onDispatch(batch).catch(() => undefined)}
      >
        Save and dispatch
      </button>
    </div>
  ),
}));

vi.mock("./post-batch-deliveries", () => ({
  PostBatchDeliveries: () => null,
}));

function renderModal(defaultChannelId = "channel-1") {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  queryClient.setQueryData(accountKeys.shell(), {
    id: getAccessTokenSubject(getAccessToken()),
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <AppShellWorkspaceContext.Provider
        value={{
          workspaceId: scope.workspaceId,
          availableWorkspaces: [],
          onSwitchWorkspace: async () => undefined,
        }}
      >
        <TestI18nProvider>
          <PostFromBotModal
            open
            channels={[]}
            defaultChannelId={defaultChannelId}
            onClose={vi.fn()}
          />
        </TestI18nProvider>
      </AppShellWorkspaceContext.Provider>
    </QueryClientProvider>,
  );
  return { ...view, client: queryClient };
}

async function createLocalDraft() {
  const button = await screen.findByRole("button", { name: "Create new" });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
}

describe("PostFromBotModal local drafts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    localStorage.setItem("selected-workspace-id", scope.workspaceId);
    signIn(scope.actorId);
    apiMocks.shell.mockImplementation(async () => ({
      id: getAccessTokenSubject(getAccessToken()),
    }));
    apiMocks.dispatchHistory.mockResolvedValue([]);
    apiMocks.connection.mockResolvedValue({
      connected: true,
      botUsername: "system_bot",
      currentWorkspaceId: "workspace-1",
    });
    apiMocks.importStatus = "idle";
    apiMocks.startImport.mockResolvedValue(true);
    apiMocks.list.mockResolvedValue({
      items: [],
      pagination: { page: 1, pageSize: 10, totalItems: 0, totalPages: 0 },
    });
  });

  it("opens a clean local editor without creating a backend batch", async () => {
    renderModal();

    await createLocalDraft();

    expect(await screen.findByText(/Editor: Mass publication/)).toBeVisible();
    expect(apiMocks.admitDispatch).not.toHaveBeenCalled();
  });

  it("restores edited values from the workspace-local draft", async () => {
    renderModal();
    await createLocalDraft();
    fireEvent.click(screen.getByRole("button", { name: "Edit local title" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Back to mass publications" }),
    );

    fireEvent.click(
      await screen.findByRole("button", {
        name: /Continue draft/,
      }),
    );

    expect(
      await screen.findByText("Editor: Locally saved campaign"),
    ).toBeVisible();
    expect(apiMocks.admitDispatch).not.toHaveBeenCalled();
  });

  it("creates the server batch only from Save and dispatch", async () => {
    const now = new Date().toISOString();
    const activeBatch = {
      id: "batch-1",
      title: "Published campaign",
      status: "ACTIVE",
      version: 1,
      postCount: 1,
      channelCount: 1,
      deliveryCount: 1,
      scheduledCount: 1,
      publishedCount: 0,
      failedCount: 0,
      nextPublicationAt: null,
      nextDeleteAt: null,
      createdAt: now,
      updatedAt: now,
      channelIds: ["channel-1"],
      defaultDeleteAfterHours: 24,
      posts: [],
    } satisfies TelegramPostBatch;
    apiMocks.admitDispatch.mockImplementation(async (_scope, payload) => ({
      id: "receipt-1",
      batchId: activeBatch.id,
      clientCommandId: payload.clientCommandId,
      queuedDeliveries: 1,
      acceptedAt: now,
    }));
    apiMocks.detail.mockResolvedValue(activeBatch);
    renderModal();
    await createLocalDraft();

    fireEvent.click(screen.getByRole("button", { name: "Save and dispatch" }));

    await waitFor(() => expect(apiMocks.admitDispatch).toHaveBeenCalledOnce());
    expect(apiMocks.admitDispatch).toHaveBeenCalledWith(
      scope,
      expect.objectContaining({
        clientCommandId: expect.stringMatching(/^[0-9a-f-]{36}$/i),
        channelIds: ["channel-1"],
        posts: [expect.not.objectContaining({ id: expect.anything() })],
      }),
    );
  });

  it("retains the exact command across a lost response, reload, and changed-payload conflict", async () => {
    apiMocks.admitDispatch
      .mockRejectedValueOnce(new Error("503 lost receipt"))
      .mockRejectedValueOnce(new Error("409 conflicting body"));
    const first = renderModal();
    await createLocalDraft();
    fireEvent.click(screen.getByRole("button", { name: "Edit local title" }));
    await waitFor(() =>
      expect(localStorage.getItem(draftKey)).toContain(
        "Locally saved campaign",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save and dispatch" }));
    await screen.findByText(/Dispatch was not confirmed/);
    const command = apiMocks.admitDispatch.mock.calls[0][1].clientCommandId;
    fireEvent.click(screen.getByRole("button", { name: "Reset local title" }));
    await waitFor(() =>
      expect(localStorage.getItem(draftKey)).toContain("admissionAttempted"),
    );
    first.unmount();
    renderModal();
    fireEvent.click(
      await screen.findByRole("button", { name: /Continue draft/ }),
    );
    expect(
      await screen.findByText("Editor: Mass publication · 2030-01-01"),
    ).toBeVisible();
    // Editing doesn't allocate a new admission key.
    fireEvent.click(
      screen.getByRole("button", { name: "Change title after attempt" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save and dispatch" }));
    await waitFor(() =>
      expect(apiMocks.admitDispatch).toHaveBeenCalledTimes(2),
    );
    expect(apiMocks.admitDispatch.mock.calls[1][1].clientCommandId).toBe(
      command,
    );
    expect(apiMocks.admitDispatch.mock.calls[1][1].title).toBe(
      "Changed after uncertainty",
    );
    expect(localStorage.getItem(draftKey)).toContain(command);
    expect(await screen.findByText(/Dispatch was not confirmed/)).toBeVisible();
  });

  it("does not submit if the retry identity cannot be persisted", async () => {
    renderModal();
    await createLocalDraft();
    const save = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("quota");
      });
    try {
      fireEvent.click(
        screen.getByRole("button", { name: "Save and dispatch" }),
      );
      expect(await screen.findByText(/Nothing was dispatched/)).toBeVisible();
      expect(apiMocks.admitDispatch).not.toHaveBeenCalled();
    } finally {
      save.mockRestore();
    }
  });

  it("recovers a committed lost response from exact receipt without repeating the command", async () => {
    const acceptedAt = new Date().toISOString();
    let receipt: TelegramPostBatchDispatchReceipt;
    apiMocks.admitDispatch.mockImplementationOnce(async (_scope, payload) => {
      receipt = {
        id: "receipt-2",
        batchId: "accepted-batch",
        clientCommandId: payload.clientCommandId,
        queuedDeliveries: 1,
        acceptedAt,
      };
      throw new Error("lost response after commit");
    });
    apiMocks.dispatchHistory.mockImplementation(async () => [receipt]);
    apiMocks.detail.mockResolvedValue({
      id: "accepted-batch",
      title: "Accepted batch",
      status: "ACTIVE",
      version: 1,
      posts: [],
      deliveryCount: 1,
      channelIds: ["channel-1"],
    });
    renderModal();
    await createLocalDraft();
    fireEvent.click(screen.getByRole("button", { name: "Edit local title" }));
    fireEvent.click(screen.getByRole("button", { name: "Save and dispatch" }));
    await screen.findByText(/Dispatch was not confirmed/);
    fireEvent.click(
      screen.getByRole("button", { name: "Check saved receipt" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Open accepted batch" }),
    );
    expect(await screen.findByText("Editor: Accepted batch")).toBeVisible();
    expect(apiMocks.admitDispatch).toHaveBeenCalledTimes(1);
    expect(apiMocks.detail).toHaveBeenCalledWith(
      "accepted-batch",
      scope,
      expect.any(AbortSignal),
    );
    expect(localStorage.getItem(draftKey)).toBeNull();
  });

  it("preserves edits after an uncertain accepted dispatch when opening its original receipt", async () => {
    let receipt: TelegramPostBatchDispatchReceipt;
    apiMocks.admitDispatch
      .mockImplementationOnce(async (_scope, payload) => {
        receipt = {
          id: "receipt-original",
          batchId: "accepted-original",
          clientCommandId: payload.clientCommandId,
          queuedDeliveries: 1,
          acceptedAt: new Date().toISOString(),
        };
        throw new Error("lost response after commit");
      })
      .mockRejectedValueOnce(new Error("409 conflicting body"));
    apiMocks.dispatchHistory.mockImplementation(async () => [receipt]);
    apiMocks.detail.mockResolvedValue({
      id: "accepted-original",
      title: "Original accepted batch",
      status: "ACTIVE",
      version: 1,
      posts: [],
      deliveryCount: 1,
      channelIds: ["channel-1"],
    });
    renderModal();
    await createLocalDraft();
    fireEvent.click(screen.getByRole("button", { name: "Edit local title" }));
    fireEvent.click(screen.getByRole("button", { name: "Save and dispatch" }));
    await screen.findByText(/Dispatch was not confirmed/);
    fireEvent.click(
      screen.getByRole("button", { name: "Change title after attempt" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save and dispatch" }));
    await waitFor(() =>
      expect(apiMocks.admitDispatch).toHaveBeenCalledTimes(2),
    );
    await screen.findByText(/Dispatch was not confirmed/);
    fireEvent.click(
      screen.getByRole("button", { name: "Check saved receipt" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Open accepted batch" }),
    );
    expect(
      await screen.findByText("Editor: Original accepted batch"),
    ).toBeVisible();
    expect(localStorage.getItem(draftKey)).toContain(
      "Changed after uncertainty",
    );
    expect(localStorage.getItem(draftKey)).toContain("changedAfterAdmission");
    expect(apiMocks.admitDispatch).toHaveBeenCalledTimes(2);
  });

  it("opens a persisted receipt from the browser after reload and clears only its matching draft", async () => {
    let receipt: TelegramPostBatchDispatchReceipt;
    apiMocks.admitDispatch.mockImplementationOnce(async (_scope, payload) => {
      receipt = {
        id: "committed-receipt",
        batchId: "accepted-after-reload",
        clientCommandId: payload.clientCommandId,
        queuedDeliveries: 1,
        acceptedAt: new Date().toISOString(),
      };
      throw new Error("lost 202");
    });
    apiMocks.dispatchHistory.mockImplementation(async () => [receipt]);
    apiMocks.detail.mockResolvedValue({
      id: "accepted-after-reload",
      title: "Accepted from history",
      status: "ACTIVE",
      version: 1,
      posts: [],
      deliveryCount: 1,
      channelIds: ["channel-1"],
    });
    const first = renderModal();
    await createLocalDraft();
    fireEvent.click(screen.getByRole("button", { name: "Edit local title" }));
    fireEvent.click(screen.getByRole("button", { name: "Save and dispatch" }));
    await screen.findByText(/Dispatch was not confirmed/);
    first.unmount();
    renderModal();
    expect(apiMocks.dispatchHistory).not.toHaveBeenCalled();
    fireEvent.click(
      await screen.findByRole("button", { name: "Dispatch receipts" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Open accepted batch" }),
    );
    expect(
      await screen.findByText("Editor: Accepted from history"),
    ).toBeVisible();
    expect(apiMocks.admitDispatch).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(draftKey)).toBeNull();
  });

  it("does not navigate to a late receipt from another actor in the same workspace", async () => {
    let resolve!: (value: TelegramPostBatchDispatchReceipt) => void;
    apiMocks.admitDispatch.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    renderModal();
    await createLocalDraft();
    fireEvent.click(screen.getByRole("button", { name: "Edit local title" }));
    await waitFor(() =>
      expect(localStorage.getItem(draftKey)).toContain(
        "Locally saved campaign",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save and dispatch" }));
    await waitFor(() => expect(apiMocks.admitDispatch).toHaveBeenCalledOnce());
    const command = apiMocks.admitDispatch.mock.calls[0][1].clientCommandId;
    await act(async () => {
      signIn("actor-2");
      resolve({
        id: "late",
        batchId: "old-actor-batch",
        clientCommandId: command,
        queuedDeliveries: 1,
        acceptedAt: new Date().toISOString(),
      });
    });
    expect(apiMocks.detail).not.toHaveBeenCalledWith(
      "old-actor-batch",
      expect.anything(),
      expect.anything(),
    );
    expect(
      screen.queryByText("Editor: Locally saved campaign"),
    ).not.toBeInTheDocument();
    expect(localStorage.getItem(draftKey)).toContain(command);
  });

  it("restores the post destination for a completed bot import", async () => {
    renderModal();
    await createLocalDraft();
    fireEvent.click(screen.getByRole("button", { name: "Import first post" }));

    await waitFor(() =>
      expect(window.localStorage.getItem(botTargetKey)).toBeTruthy(),
    );
    await apiMocks.flowOptions?.onImported([
      {
        title: "Imported",
        text: "Recovered post",
        imageUrls: [],
        buttonRows: [],
      } as never,
    ]);

    expect(await screen.findByText("First post: Recovered post")).toBeVisible();
    expect(screen.getByText(/Selected after import:/)).toHaveTextContent(
      /^Selected after import: .+/,
    );
    expect(window.localStorage.getItem(botTargetKey)).toBeNull();
  });

  it("imports several forwarded posts and creates missing batch publications", async () => {
    renderModal();
    await createLocalDraft();

    fireEvent.click(
      screen.getByRole("button", { name: "Import multiple posts" }),
    );
    await waitFor(() => expect(apiMocks.startImport).toHaveBeenCalledOnce());
    expect(apiMocks.flowOptions).toEqual(
      expect.objectContaining({ mode: "multiple" }),
    );

    await apiMocks.flowOptions?.onImported([
      {
        title: "First",
        text: "First forwarded post",
        imageUrls: [],
        buttonRows: [],
      } as never,
      {
        title: "Second",
        text: "Second forwarded post",
        imageUrls: [],
        buttonRows: [],
      } as never,
    ]);

    expect(
      await screen.findByText(
        "Posts: First forwarded post | Second forwarded post",
      ),
    ).toBeVisible();
  });

  it("keeps the bot import action available while an earlier import is waiting", async () => {
    apiMocks.importStatus = "waiting";
    window.localStorage.setItem(botTargetKey, "restored-post");
    renderModal();
    await createLocalDraft();

    expect(await screen.findByText(/Importing:/)).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Import first post" }),
    ).toBeEnabled();
    expect(
      screen.queryByText(/Send the posts to System Bot/),
    ).not.toBeInTheDocument();
  });

  it("does not replace the previous post destination when a new start is declined", async () => {
    apiMocks.startImport.mockResolvedValue(false);
    window.localStorage.setItem(botTargetKey, "previous-post");
    renderModal();
    await createLocalDraft();

    fireEvent.click(screen.getByRole("button", { name: "Import first post" }));

    await waitFor(() => expect(apiMocks.startImport).toHaveBeenCalledOnce());
    expect(window.localStorage.getItem(botTargetKey)).toBe("previous-post");
  });
});
