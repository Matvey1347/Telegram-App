import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  TelegramDraftImportOperation,
  TelegramUnifiedImportManifest,
} from "@telegram-system/shared";
import { accountKeys } from "@/lib/query-keys";
import { AppShellWorkspaceContext } from "@/providers/app-shell-workspace";
import { renderWithI18n } from "@/test/render-with-i18n";
import { UnifiedImportModal } from "./unified-import-modal";

const api = vi.hoisted(() => ({
  admitDraftImport: vi.fn(),
  applyUnifiedImportWithProgress: vi.fn(),
  cancelDraftImport: vi.fn(),
  getDraftImport: vi.fn(),
  listDraftImports: vi.fn(),
  lookupManagedPosts: vi.fn().mockResolvedValue({ items: [], missingIds: [] }),
  postGroupSummaries: vi.fn().mockResolvedValue([]),
  previewUnifiedImport: vi.fn(),
}));

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  telegramChannelsApi: api,
}));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast: vi.fn(), startOperation: vi.fn() }),
}));

const manifest = {
  version: 1,
  posts: [
    { action: "CREATE", ref: "first", title: "First draft", text: "Text" },
    {
      action: "CREATE",
      ref: "second",
      title: "Second draft",
      text: "More text",
    },
  ],
} satisfies TelegramUnifiedImportManifest;

const accepted: TelegramDraftImportOperation = {
  id: "operation-1",
  manifestHash: "test-hash",
  status: "PENDING",
  total: 2,
  completed: 0,
  items: [],
  createdAt: "2026-12-06T09:00:00Z",
  updatedAt: "2026-12-06T09:00:00Z",
};

const firstDraft = {
  ref: "first",
  status: "CREATED",
  postId: "post-1",
} as const;

function renderImport() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(accountKeys.shell(), { id: "actor-1" });
  const onApplied = vi.fn().mockResolvedValue(undefined);
  const onClose = vi.fn();
  const view = renderWithI18n(
    <QueryClientProvider client={client}>
      <AppShellWorkspaceContext.Provider
        value={{
          workspaceId: "workspace-1",
          availableWorkspaces: [],
          onSwitchWorkspace: async () => {},
        }}
      >
        <UnifiedImportModal
          open
          channelId="channel-1"
          channelTitle="Business"
          onClose={onClose}
          onApplied={onApplied}
        />
      </AppShellWorkspaceContext.Provider>
    </QueryClientProvider>,
  );
  return { ...view, onApplied, onClose };
}

async function submitManifest(input: TelegramUnifiedImportManifest = manifest) {
  fireEvent.paste(
    screen.getByRole("region", { name: "File drop and paste area" }),
    {
      clipboardData: { files: [], getData: () => JSON.stringify(input) },
    },
  );
  const submit = screen.getByRole("button", { name: "Import" });
  await waitFor(() => expect(submit).toBeEnabled());
  fireEvent.click(submit);
}

describe("Durable draft import in the unified modal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    api.listDraftImports.mockResolvedValue([]);
    api.previewUnifiedImport.mockResolvedValue({
      valid: true,
      manifestHash: accepted.manifestHash,
      sections: [],
    });
    api.admitDraftImport.mockResolvedValue(accepted);
  });

  it("recovers a partial result from the server after closing and reopening", async () => {
    const first = renderImport();
    await submitManifest();
    expect(await screen.findByText("Queued")).toBeVisible();
    expect(api.admitDraftImport).toHaveBeenCalledWith(
      "channel-1",
      expect.objectContaining({
        manifestHash: "test-hash",
        clientCommandId: expect.stringMatching(/^\d{13}:[\da-f-]{36}$/u),
      }),
      { workspaceId: "workspace-1", actorId: "actor-1" },
    );
    expect(api.applyUnifiedImportWithProgress).not.toHaveBeenCalled();
    expect(first.onApplied).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));
    expect(first.onClose).toHaveBeenCalledOnce();
    first.unmount();

    api.listDraftImports.mockResolvedValue([
      {
        ...accepted,
        status: "PARTIAL",
        completed: 2,
        items: [
          firstDraft,
          {
            ref: "second",
            status: "FAILED",
            error: "The draft could not be saved",
          },
        ],
      } satisfies TelegramDraftImportOperation,
    ]);
    const reopened = renderImport();
    expect(
      await screen.findByText("second: The draft could not be saved"),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Open draft first" }),
    ).toHaveAttribute("href", "/telegram-posts/channel-1/editor?postId=post-1");
    expect(screen.getByText("2/2")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Cancel import" }),
    ).not.toBeInTheDocument();
    await waitFor(() =>
      expect(reopened.onApplied).toHaveBeenCalledWith("drafts"),
    );
  });

  it("uses a durable command for CREATE and a confirmed ordinary draft UPDATE", async () => {
    const mixed: TelegramUnifiedImportManifest = {
      version: 1,
      posts: [
        manifest.posts[0],
        {
          ref: "update",
          action: "UPDATE",
          id: "existing",
          text: "Updated content",
        },
      ],
    };
    api.previewUnifiedImport.mockResolvedValue({
      valid: true,
      manifestHash: "mixed-hash",
      sections: [
        {
          key: "posts",
          validCount: 2,
          invalidCount: 0,
          items: [
            {
              ref: "first",
              label: "First draft",
              action: "CREATE",
              valid: true,
              errors: [],
              warnings: [],
            },
            {
              ref: "update",
              label: "Existing draft",
              entityId: "existing",
              action: "UPDATE",
              valid: true,
              errors: [],
              warnings: [],
              draftUpdateRevision: "2026-12-06T09:00:00.000Z",
            },
          ],
        },
      ],
    });
    const view = renderImport();
    await submitManifest(mixed);
    await waitFor(() =>
      expect(api.admitDraftImport).toHaveBeenCalledWith(
        "channel-1",
        expect.objectContaining({
          manifestHash: "mixed-hash",
          manifest: mixed,
        }),
        expect.anything(),
      ),
    );
    expect(api.applyUnifiedImportWithProgress).not.toHaveBeenCalled();
    view.unmount();
    api.listDraftImports.mockResolvedValue([
      {
        ...accepted,
        status: "SUCCESS",
        completed: 2,
        items: [
          firstDraft,
          { ref: "update", status: "UPDATED", postId: "existing" },
        ],
      },
    ]);
    renderImport();
    expect(
      await screen.findByRole("link", { name: "Open draft update" }),
    ).toHaveAttribute(
      "href",
      "/telegram-posts/channel-1/editor?postId=existing",
    );
  });

  it("restores related entity results and refreshes the full channel view", async () => {
    const related: TelegramUnifiedImportManifest = {
      version: 1,
      groups: [{ ref: "group", action: "CREATE", title: "Group" }],
      hypotheses: [
        { ref: "hypothesis", action: "CREATE", value: { name: "Hypothesis" } },
      ],
      posts: [
        {
          ref: "first",
          action: "CREATE",
          title: "Related draft",
          groupRef: "group",
          hypothesisRefs: ["hypothesis"],
        },
      ],
    };
    api.admitDraftImport.mockResolvedValue({ ...accepted, total: 3 });
    const view = renderImport();
    await submitManifest(related);
    await waitFor(() =>
      expect(api.admitDraftImport).toHaveBeenCalledWith(
        "channel-1",
        expect.objectContaining({ manifest: related }),
        expect.anything(),
      ),
    );
    expect(api.applyUnifiedImportWithProgress).not.toHaveBeenCalled();
    view.unmount();
    api.listDraftImports.mockResolvedValue([
      {
        ...accepted,
        total: 3,
        completed: 3,
        status: "SUCCESS",
        items: [
          { ref: "group", status: "GROUP_CREATED", entityId: "group-1" },
          {
            ref: "hypothesis",
            status: "HYPOTHESIS_CREATED",
            entityId: "hypothesis-1",
          },
          firstDraft,
        ],
      },
    ]);
    const reopened = renderImport();
    expect(
      await screen.findByRole("link", { name: "Open groups (group)" }),
    ).toHaveAttribute("href", "/telegram-posts/channel-1/groups");
    expect(
      screen.getByRole("link", { name: "Open hypotheses (hypothesis)" }),
    ).toHaveAttribute("href", "/telegram-posts/channel-1/hypotheses");
    await waitFor(() =>
      expect(reopened.onApplied).toHaveBeenCalledWith(undefined),
    );
  });

  it("refreshes hypothesis data when an existing draft's links were cleared", async () => {
    api.listDraftImports.mockResolvedValue([
      {
        ...accepted,
        total: 1,
        completed: 1,
        status: "SUCCESS",
        items: [
          {
            ref: "clear",
            status: "UPDATED",
            postId: "existing",
            hypothesesChanged: true,
          },
        ],
      },
    ]);
    const view = renderImport();
    expect(
      await screen.findByRole("link", { name: "Open draft clear" }),
    ).toBeVisible();
    await waitFor(() => expect(view.onApplied).toHaveBeenCalledWith(undefined));
  });

  it("restores an updated group with the original group route", async () => {
    api.listDraftImports.mockResolvedValue([
      {
        ...accepted,
        total: 1,
        completed: 1,
        status: "SUCCESS",
        items: [
          {
            ref: "updated",
            status: "GROUP_UPDATED",
            entityId: "group-existing",
          },
        ],
      },
    ]);
    const view = renderImport();
    expect(
      await screen.findByRole("link", { name: "Open groups (updated)" }),
    ).toHaveAttribute("href", "/telegram-posts/channel-1/groups");
    await waitFor(() => expect(view.onApplied).toHaveBeenCalledWith(undefined));
  });

  it("restores a deletion receipt without linking to the deleted draft", async () => {
    api.listDraftImports.mockResolvedValue([
      {
        ...accepted,
        total: 1,
        completed: 1,
        status: "SUCCESS",
        items: [{ ref: "removed", status: "DELETED", postId: "old-post" }],
      },
    ]);
    const view = renderImport();
    expect(await screen.findByText("Deleted draft removed")).toBeVisible();
    expect(
      screen.queryByRole("link", { name: "Deleted draft removed" }),
    ).not.toBeInTheDocument();
    await waitFor(() => expect(view.onApplied).toHaveBeenCalledWith(undefined));
  });

  it("preserves completed drafts when the user explicitly stops a running import", async () => {
    const running: TelegramDraftImportOperation = {
      ...accepted,
      status: "RUNNING",
      completed: 1,
      items: [firstDraft],
    };
    api.listDraftImports.mockResolvedValue([running]);
    api.cancelDraftImport.mockResolvedValue({
      ...running,
      status: "CANCELLED",
    });
    const view = renderImport();
    fireEvent.click(
      await screen.findByRole("button", { name: "Cancel import" }),
    );

    expect(await screen.findByText("Cancelled")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Open draft first" }),
    ).toBeVisible();
    expect(screen.getByText("1/2")).toBeVisible();
    expect(api.cancelDraftImport).toHaveBeenCalledWith(
      "channel-1",
      accepted.id,
      { workspaceId: "workspace-1", actorId: "actor-1" },
    );
    await waitFor(() => expect(view.onApplied).toHaveBeenCalledOnce());
  });

  it("retries a lost admission response with the same command and clears it after acceptance", async () => {
    api.admitDraftImport.mockRejectedValueOnce(new Error("Connection lost"));
    const first = renderImport();
    await submitManifest();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not confirm the action",
    );
    first.unmount();

    renderImport();
    await submitManifest();
    expect(await screen.findByText("Queued")).toBeVisible();
    const firstCommand = api.admitDraftImport.mock.calls[0][1].clientCommandId;
    expect(api.admitDraftImport.mock.calls[1][1].clientCommandId).toBe(
      firstCommand,
    );

    await submitManifest();
    await waitFor(() => expect(api.admitDraftImport).toHaveBeenCalledTimes(3));
    expect(api.admitDraftImport.mock.calls[2][1].clientCommandId).not.toBe(
      firstCommand,
    );
  });

  it("clears an expired retry token and waits for the user to start a new import", async () => {
    api.admitDraftImport.mockRejectedValueOnce({
      isAxiosError: true,
      response: { data: { code: "TELEGRAM_DRAFT_IMPORT_COMMAND_EXPIRED" } },
    });
    renderImport();
    await submitManifest();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The retry window expired.",
    );
    expect(api.admitDraftImport).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByText("Queued")).toBeVisible();
    expect(api.admitDraftImport.mock.calls[1][1].clientCommandId).not.toBe(
      api.admitDraftImport.mock.calls[0][1].clientCommandId,
    );
  });

  it("only fetches active detail while visible and stops after the server reports failure", async () => {
    vi.useFakeTimers();
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("visible");
    try {
      api.listDraftImports.mockResolvedValue([accepted]);
      api.getDraftImport.mockResolvedValue({
        ...accepted,
        status: "FAILED",
        completed: 2,
        items: [
          { ref: "first", status: "FAILED", error: "Draft was rejected" },
          { ref: "second", status: "FAILED", error: "Draft was rejected" },
        ],
      } satisfies TelegramDraftImportOperation);
      await act(async () => {
        renderImport();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(screen.getByText("Queued")).toBeVisible();

      visibility.mockReturnValue("hidden");
      fireEvent(document, new Event("visibilitychange"));
      fireEvent(window, new Event("online"));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(api.getDraftImport).not.toHaveBeenCalled();

      visibility.mockReturnValue("visible");
      fireEvent(document, new Event("visibilitychange"));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2505);
      });
      expect(screen.getByText("Failed")).toBeVisible();
      expect(api.getDraftImport).toHaveBeenCalledOnce();
      visibility.mockReturnValue("hidden");
      fireEvent(document, new Event("visibilitychange"));
      visibility.mockReturnValue("visible");
      fireEvent(document, new Event("visibilitychange"));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(api.getDraftImport).toHaveBeenCalledOnce();
      expect(api.listDraftImports).toHaveBeenCalledOnce();
    } finally {
      visibility.mockRestore();
      vi.useRealTimers();
    }
  });

  it("recovers a failed status read on reconnect and stops requesting after completion", async () => {
    vi.useFakeTimers();
    try {
      api.listDraftImports.mockResolvedValue([accepted]);
      api.getDraftImport
        .mockRejectedValueOnce(new Error("Offline"))
        .mockResolvedValueOnce({
          ...accepted,
          status: "SUCCESS",
          completed: 2,
          items: [
            firstDraft,
            { ref: "second", status: "CREATED", postId: "post-2" },
          ],
        } satisfies TelegramDraftImportOperation);
      const { unmount } = renderImport();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2505);
      });
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Could not refresh draft imports.",
      );
      expect(api.getDraftImport).toHaveBeenCalledOnce();

      fireEvent(window, new Event("online"));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(screen.getByText("Completed")).toBeVisible();
      expect(api.getDraftImport).toHaveBeenCalledTimes(2);

      fireEvent(window, new Event("online"));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      unmount();
      fireEvent(window, new Event("online"));
      expect(api.getDraftImport).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("refreshes the operation history once on reconnect after its initial read fails", async () => {
    api.listDraftImports
      .mockRejectedValueOnce(new Error("Offline"))
      .mockResolvedValueOnce([accepted]);
    renderImport();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not refresh draft imports.",
    );

    fireEvent(window, new Event("online"));
    expect(await screen.findByText("Queued")).toBeVisible();
    expect(api.listDraftImports).toHaveBeenCalledTimes(2);
    expect(api.admitDraftImport).not.toHaveBeenCalled();
  });
});
