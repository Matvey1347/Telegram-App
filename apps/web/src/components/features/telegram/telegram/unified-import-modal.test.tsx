import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  TELEGRAM_UNIFIED_IMPORT_INSTRUCTION,
  type WorkspaceJob,
} from "@telegram-system/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AxiosError } from "axios";
import { telegramChannelsApi, workspaceJobsApi } from "@/lib/api";
import { workspaceJobKeys } from "@/lib/query-keys";
import { renderWithI18n } from "@/test/render-with-i18n";
import { UnifiedImportModal } from "./unified-import-modal";

const pushToast = vi.fn();
const operation = {
  update: vi.fn(),
  succeed: vi.fn(),
  fail: vi.fn(),
  dismiss: vi.fn(),
};
const startOperation = vi.fn(() => operation);

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    workspaceJobsApi: { get: vi.fn() },
    telegramChannelsApi: {
      unifiedImportContext: vi.fn(),
      previewUnifiedImport: vi.fn(),
      applyUnifiedImportJob: vi.fn(),
      unifiedImportOutcome: vi.fn(),
      postGroupSummaries: vi.fn().mockResolvedValue([]),
      lookupManagedPosts: vi
        .fn()
        .mockResolvedValue({ items: [], missingIds: [] }),
    },
  };
});
const { track, retry } = vi.hoisted(() => ({ track: vi.fn(), retry: vi.fn() }));
vi.mock("@/providers/workspace-jobs-provider", () => ({
  useWorkspaceJobs: () => ({ track, retry }),
  useWorkspaceJob: () => ({ job: undefined }),
}));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast, startOperation }),
}));
vi.mock("./managed-posts-import-source", () => ({
  ManagedPostsImportSource: ({
    locked,
    onContent,
  }: {
    locked: boolean;
    onContent: (content: string) => void;
  }) => (
    <button
      type="button"
      data-locked={locked}
      onClick={() =>
        onContent(
          JSON.stringify({
            version: 1,
            groups: [],
            hypotheses: [
              {
                ref: "hyp-new",
                action: "CREATE",
                icon: "🧠",
                value: { name: "Growth hypothesis", status: "ACTIVE" },
              },
            ],
            posts: [
              {
                ref: "post-new",
                action: "CREATE",
                title: "New publication",
                text: "Text",
                imported: false,
              },
              {
                ref: "post-imported",
                action: "CREATE",
                title: "Imported publication",
                text: "Text",
                imported: true,
              },
              {
                ref: "post-update",
                action: "UPDATE",
                id: "post-update",
                title: "Updated publication",
                text: "Updated text",
                imported: false,
              },
            ],
            schedule: [
              {
                action: "SCHEDULE",
                postRef: "post-new",
                slotId: "slot-1",
                scheduledAt: "2026-09-16T08:10:00+02:00",
              },
              {
                action: "SCHEDULE",
                postId: "post-rescheduled",
                slotId: "slot-2",
                scheduledAt: "2026-09-18T08:10:00+02:00",
              },
              { action: "UNSCHEDULE", postId: "post-scheduled" },
            ],
            delete: {
              groups: [],
              hypotheses: [],
              posts: [{ id: "post-existing" }],
            },
          }),
        )
      }
    >
      Paste valid JSON
    </button>
  ),
}));

function render(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return renderWithI18n(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

describe("UnifiedImportModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("explains why Import is disabled when preview validation fails", async () => {
    vi.mocked(telegramChannelsApi.previewUnifiedImport).mockResolvedValue({
      version: 1,
      valid: false,
      manifestHash: "invalid-manifest",
      sections: [
        { key: "groups", validCount: 0, invalidCount: 0, items: [] },
        { key: "hypotheses", validCount: 0, invalidCount: 0, items: [] },
        { key: "posts", validCount: 0, invalidCount: 0, items: [] },
        {
          key: "schedule",
          validCount: 0,
          invalidCount: 1,
          items: [
            {
              ref: "post-scheduled",
              action: "UNSCHEDULE",
              label: "Scheduled publication",
              valid: false,
              warnings: [],
              errors: ["Only a scheduled post can be unscheduled"],
            },
          ],
        },
      ],
    });

    render(
      <UnifiedImportModal
        open
        channelId="channel-1"
        channelTitle="Business"
        onClose={vi.fn()}
        onApplied={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Paste valid JSON" }));

    expect(await screen.findByText("Valid: 0 · Errors: 1")).toBeVisible();
    expect(screen.getByRole("button", { name: "Import" })).toBeDisabled();
  });

  it("downloads the canonical instruction together with a context response that lacks it", async () => {
    vi.mocked(telegramChannelsApi.unifiedImportContext).mockResolvedValue(
      new Blob(["full context"]),
    );
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn(() => "blob:context"),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: vi.fn(),
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    render(
      <UnifiedImportModal
        open
        channelId="channel-1"
        channelTitle="Business"
        onClose={vi.fn()}
        onApplied={vi.fn()}
      />,
    );

    expect(
      screen.queryByText("How to prepare a complete import"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Full manifest rules and examples"),
    ).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Download instruction + full context",
      }),
    );

    await waitFor(() => {
      expect(telegramChannelsApi.unifiedImportContext).toHaveBeenCalledWith(
        "channel-1",
      );
      expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    });
    const downloadedBlob = vi.mocked(URL.createObjectURL).mock.calls[0]?.[0];
    expect(downloadedBlob).toBeInstanceOf(Blob);
    const downloadedText = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error);
      reader.onload = () => resolve(String(reader.result ?? ""));
      reader.readAsText(downloadedBlob as Blob);
    });
    expect(downloadedText.startsWith(TELEGRAM_UNIFIED_IMPORT_INSTRUCTION)).toBe(
      true,
    );
    expect(downloadedText).toContain('"placementMode":"CUSTOM"');
    expect(downloadedText).toContain('"editorial": {');
    expect(downloadedText).not.toContain('"hypotheses":');
    expect(downloadedText).toContain(
      "CUSTOM планирует публикацию на произвольные будущие дату и время",
    );
    expect(downloadedText).toContain("full context");
  });

  it("automatically builds preview after JSON is pasted", async () => {
    vi.mocked(telegramChannelsApi.previewUnifiedImport).mockResolvedValue({
      version: 1,
      valid: true,
      manifestHash: "manifest-hash",
      sections: [
        {
          key: "groups",
          validCount: 0,
          invalidCount: 0,
          items: [],
        },
        {
          key: "hypotheses",
          validCount: 4,
          invalidCount: 0,
          items: [
            {
              ref: "hyp-new",
              action: "CREATE",
              label: "Growth hypothesis",
              icon: "🧠",
              status: "ACTIVE",
              valid: true,
              warnings: [],
              errors: [],
            },
          ],
        },
        {
          key: "posts",
          validCount: 3,
          invalidCount: 0,
          items: [
            {
              ref: "post-new",
              action: "CREATE",
              label: "New publication",
              valid: true,
              warnings: [],
              errors: [],
              imported: false,
            },
            {
              ref: "post-imported",
              action: "CREATE",
              label: "Imported publication",
              valid: true,
              warnings: [],
              errors: [],
              imported: true,
            },
            {
              ref: "post-update",
              entityId: "post-update",
              action: "UPDATE",
              label: "Updated publication",
              valid: true,
              warnings: [],
              errors: [],
              imported: false,
              changes: [
                {
                  field: "title",
                  before: "Original publication",
                  after: "Updated publication",
                },
              ],
            },
            {
              ref: "delete:post:post-existing",
              entityId: "post-existing",
              action: "DELETE",
              label: "Existing publication",
              icon: "📝",
              text: "Existing Telegram body",
              imageUrls: [],
              valid: true,
              warnings: [],
              errors: [],
            },
          ],
        },
        {
          key: "schedule",
          validCount: 2,
          invalidCount: 0,
          items: [
            {
              ref: "post-new",
              action: "SCHEDULE",
              label: "2026-09-16T08:10:00+02:00",
              valid: true,
              warnings: [],
              errors: [],
            },
            {
              ref: "post-rescheduled",
              entityId: "post-rescheduled",
              action: "SCHEDULE",
              label: "Moved publication",
              icon: "cmtechnicaliconid",
              iconPresentation: { type: "unicode", value: "📆" },
              text: "Moved body",
              imageUrls: [],
              scheduledAt: "2026-09-18T08:10:00+02:00",
              valid: true,
              warnings: [],
              errors: [],
            },
            {
              ref: "post-scheduled",
              entityId: "post-scheduled",
              action: "UNSCHEDULE",
              label: "Scheduled publication",
              icon: "🗓️",
              text: "Scheduled body",
              imageUrls: [],
              scheduledAt: "2026-09-17T08:10:00+02:00",
              slotId: "slot-old",
              slotKind: "CONTENT",
              valid: true,
              warnings: [],
              errors: [],
            },
          ],
        },
      ],
    });

    render(
      <UnifiedImportModal
        open
        channelId="channel-1"
        channelTitle="Business"
        onClose={vi.fn()}
        onApplied={vi.fn()}
      />,
    );

    expect(screen.getByRole("dialog", { name: "Import" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Preview" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Paste valid JSON" }));

    await waitFor(() =>
      expect(telegramChannelsApi.previewUnifiedImport).toHaveBeenCalledOnce(),
    );
    expect(telegramChannelsApi.previewUnifiedImport).toHaveBeenCalledWith(
      "channel-1",
      expect.objectContaining({ version: 1 }),
    );
    expect(await screen.findByRole("tab", { name: "Posts 4" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "Calendar 3" })).toBeVisible();
    expect(
      screen.queryByRole("tab", { name: /Groups/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: "Content hypotheses 1" }),
    ).toBeVisible();
    const createTab = screen.getByRole("tab", { name: "Create (2)" });
    expect(createTab).toBeVisible();
    expect(createTab.className).not.toContain("shadow-");
    expect(screen.getByRole("tab", { name: "Update (1)" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "Delete (1)" })).toBeVisible();
    expect(screen.queryByText("Updated publication")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Update (1)" }));
    expect(screen.getAllByText("Updated publication").length).toBeGreaterThan(
      0,
    );
    expect(screen.getByText("UPDATE")).toBeVisible();
    const postChanges = document.querySelector<HTMLElement>(
      '[data-import-item-ref="post-update"]',
    );
    expect(postChanges).not.toBeNull();
    expect(
      within(postChanges!).getByText("Original publication"),
    ).toBeVisible();
    expect(within(postChanges!).getByText("Updated publication")).toBeVisible();
    fireEvent.click(screen.getByRole("tab", { name: "Create (2)" }));
    expect(
      screen.getByRole("button", { name: "Not imported (1)" }),
    ).toBeVisible();
    expect(screen.getAllByText("New publication").length).toBeGreaterThan(0);

    fireEvent.change(screen.getByPlaceholderText("One search query per line"), {
      target: { value: "quiet lake\nmountain view" },
    });
    await waitFor(() =>
      expect(telegramChannelsApi.previewUnifiedImport).toHaveBeenCalledTimes(2),
    );
    expect(telegramChannelsApi.previewUnifiedImport).toHaveBeenLastCalledWith(
      "channel-1",
      expect.objectContaining({
        posts: expect.arrayContaining([
          expect.objectContaining({
            ref: "post-new",
            imageSearch: ["quiet lake", "mountain view"],
          }),
          expect.objectContaining({
            ref: "post-update",
            action: "UPDATE",
          }),
        ]),
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Hypothesis: Select hypotheses" }));
    fireEvent.click(screen.getByRole("button", { name: /Growth hypothesis/ }));
    await waitFor(() =>
      expect(telegramChannelsApi.previewUnifiedImport).toHaveBeenCalledTimes(3),
    );
    expect(telegramChannelsApi.previewUnifiedImport).toHaveBeenLastCalledWith(
      "channel-1",
      expect.objectContaining({
        posts: expect.arrayContaining([
          expect.objectContaining({
            ref: "post-new",
            hypothesisRefs: ["hyp-new"],
          }),
        ]),
      }),
    );

    fireEvent.click(screen.getByRole("tab", { name: "Content hypotheses 1" }));
    fireEvent.click(
      screen.getByRole("button", {
        name: "Remove this operation from import",
      }),
    );
    await waitFor(() =>
      expect(telegramChannelsApi.previewUnifiedImport).toHaveBeenLastCalledWith(
        "channel-1",
        expect.objectContaining({
          hypotheses: [],
          posts: expect.arrayContaining([
            expect.objectContaining({ ref: "post-new", hypothesisRefs: [] }),
          ]),
        }),
      ),
    );
    fireEvent.click(screen.getByRole("tab", { name: "Posts 4" }));

    fireEvent.click(screen.getByRole("button", { name: "Imported (1)" }));
    expect(screen.getAllByText("Imported publication").length).toBeGreaterThan(
      0,
    );
    expect(screen.getByRole("button", { name: "Import" })).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: "Cancel" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Delete (1)" }));
    expect(screen.getByText("Existing Telegram body")).toBeVisible();
    expect(
      screen.getByRole("link", {
        name: "Open Existing publication in a new tab",
      }),
    ).toHaveAttribute("href", expect.stringContaining("postId=post-existing"));

    fireEvent.click(screen.getByRole("tab", { name: "Calendar 3" }));
    const importedCalendarTab = screen.getByRole("button", {
      name: "Imported (0)",
    });
    fireEvent.click(importedCalendarTab);
    expect(importedCalendarTab.className).toContain("bg-blue-600");
    expect(
      screen.getByText("There are no calendar operations in this tab."),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Not imported (2)" }));
    expect(screen.getByRole("tab", { name: "Schedule (2)" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "Unschedule (1)" })).toBeVisible();
    expect(screen.queryByText("cmtechnicaliconid")).not.toBeInTheDocument();
    expect(screen.getByText("📆")).toBeVisible();
    expect(
      screen.getByRole("link", {
        name: "Open Moved publication in a new tab",
      }),
    ).toHaveAttribute(
      "href",
      expect.stringContaining("postId=post-rescheduled"),
    );
    expect(screen.queryByText("Scheduled body")).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Open New publication in a new tab" }),
    );
    expect(screen.getByRole("tab", { name: "Posts 4" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getAllByText("New publication").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("tab", { name: "Calendar 3" }));
    expect(screen.queryByText("Select publication")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add slot" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Unschedule (1)" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Preview Scheduled publication" }),
    );
    expect(screen.getByText("Scheduled body")).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Edit publication date and time for Scheduled publication",
      }),
    );
    expect(screen.getByDisplayValue("2026-09-17")).toBeInTheDocument();
    fireEvent.change(screen.getByDisplayValue("08:10"), {
      target: { value: "09:25" },
    });
    await waitFor(() => {
      const latestManifest = vi
        .mocked(telegramChannelsApi.previewUnifiedImport)
        .mock.calls.at(-1)?.[1];
      const editedSchedule = latestManifest?.schedule?.find(
        (row) => row.postId === "post-scheduled",
      );
      expect(editedSchedule).toEqual(
        expect.objectContaining({ action: "SCHEDULE" }),
      );
      const editedDate = new Date(editedSchedule!.scheduledAt!);
      expect(editedDate.getHours()).toBe(9);
      expect(editedDate.getMinutes()).toBe(25);
    });
  });

  it("keeps the edited publication selected after preview refresh", async () => {
    let previewRevision = 0;
    vi.mocked(telegramChannelsApi.previewUnifiedImport).mockImplementation(
      async (_channelId, manifest) => ({
        version: 1,
        valid: true,
        manifestHash: `selection-${++previewRevision}`,
        sections: [
          { key: "groups", validCount: 0, invalidCount: 0, items: [] },
          { key: "hypotheses", validCount: 0, invalidCount: 0, items: [] },
          {
            key: "posts",
            validCount: manifest.posts?.length ?? 0,
            invalidCount: 0,
            items: (manifest.posts ?? []).map((post) => ({
              ref: post.ref,
              action: post.action,
              label: post.title ?? post.ref,
              imported: post.imported,
              valid: true,
              warnings: [],
              errors: [],
            })),
          },
          { key: "schedule", validCount: 0, invalidCount: 0, items: [] },
        ],
      }),
    );

    render(
      <UnifiedImportModal
        open
        channelId="channel-1"
        channelTitle="Business"
        onClose={vi.fn()}
        onApplied={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Paste valid JSON" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Imported (1)" }),
    );

    fireEvent.change(screen.getByDisplayValue("Imported publication"), {
      target: { value: "Imported publication edited" },
    });

    await waitFor(() =>
      expect(telegramChannelsApi.previewUnifiedImport).toHaveBeenCalledTimes(2),
    );
    expect(
      screen.getByDisplayValue("Imported publication edited"),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Imported (1)" })).toHaveClass(
      "bg-blue-600",
    );
  });

  const job = (changes: object = {}) =>
    ({
      id: "job",
      kind: "posts.unified_import",
      status: "RUNNING",
      canRetry: false,
      progress: { phase: "SAVING", completed: 0, total: 3, failed: 0 },
      failures: [],
      error: null,
      ...changes,
    }) as unknown as WorkspaceJob;
  const partial = job({
    status: "PARTIAL",
    canRetry: true,
    progress: { phase: "SCHEDULING", completed: 2, total: 3, failed: 1 },
    failures: [
      {
        stepKey: "schedule:0",
        title: "New publication",
        channel: null,
        retryable: true,
        error: { code: "TELEGRAM_POST_SCHEDULE_IN_PAST", message: "raw" },
      },
    ],
  });

  /** Opens the window with a valid file and presses Import. */
  async function startImport() {
    vi.mocked(telegramChannelsApi.previewUnifiedImport).mockImplementation(
      async (_channelId, manifest) => ({
        version: 1,
        valid: true,
        manifestHash: "hash",
        sections: [
          { key: "groups", validCount: 0, invalidCount: 0, items: [] },
          { key: "hypotheses", validCount: 0, invalidCount: 0, items: [] },
          {
            key: "posts",
            validCount: 1,
            invalidCount: 0,
            items: [
              {
                ref: "post-new",
                action: "CREATE",
                label: "New publication",
                valid: true,
                warnings: [],
                errors: [],
              },
            ],
          },
          {
            key: "schedule",
            validCount: 1,
            invalidCount: 0,
            items: [
              {
                ref: "post-new",
                action: "SCHEDULE",
                label: "New publication",
                scheduledAt: manifest.schedule?.[0]?.scheduledAt,
                valid: true,
                warnings: [],
                errors: [],
              },
            ],
          },
        ],
      }),
    );
    const onClose = vi.fn();
    const onApplied = vi.fn().mockResolvedValue(undefined);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    renderWithI18n(
      <QueryClientProvider client={client}>
        <UnifiedImportModal
          open
          channelId="channel-1"
          channelTitle="Business"
          onClose={onClose}
          onApplied={onApplied}
        />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Paste valid JSON" }));
    await pressImport();
    return {
      onClose,
      onApplied,
      finish: (end: WorkspaceJob) =>
        act(async () => {
          client.setQueryData(workspaceJobKeys.detail("job"), end);
        }),
    };
  }
  const pressImport = async () => {
    const button = screen.getByRole("button", { name: "Import" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
  };

  const sourceLocked = () =>
    screen.getByRole("button", { name: "Paste valid JSON" }).dataset.locked;
  /** Longer than the pause before a preview is asked for. */
  const previewSettled = () =>
    act(() => new Promise((resolve) => setTimeout(resolve, 250)));

  it("hands the file to the server and may be closed at once", async () => {
    vi.mocked(telegramChannelsApi.applyUnifiedImportJob).mockResolvedValue({
      job: job(),
      replayed: false,
    });
    const { onClose, onApplied, finish } = await startImport();
    expect(await screen.findByText(/You may close the window/)).toBeVisible();
    expect(telegramChannelsApi.applyUnifiedImportJob).toHaveBeenCalledWith(
      "channel-1",
      expect.objectContaining({ version: 1 }),
      "hash",
      expect.any(String),
    );
    expect(track).toHaveBeenCalledWith(job());
    fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));
    expect(onClose).toHaveBeenCalledTimes(1);

    await finish(job({ status: "SUCCEEDED" }));
    await waitFor(() => expect(onApplied).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("New publication")).not.toBeInTheDocument();
  });

  it("shows what failed at its row and goes on with the same job", async () => {
    vi.mocked(telegramChannelsApi.applyUnifiedImportJob).mockImplementation(
      async (_channelId, manifest) => {
        vi.mocked(telegramChannelsApi.unifiedImportOutcome).mockResolvedValue({
          manifest: {
            ...manifest,
            posts: manifest.posts?.map((post) => ({ ...post, imported: true })),
          },
        });
        return { job: job(), replayed: false };
      },
    );
    retry.mockResolvedValue(job());
    const { finish } = await startImport();
    await screen.findByText(/You may close the window/);
    await finish(partial);

    expect(await screen.findByRole("tab", { name: "Calendar 1" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(
      screen.getByText(/Publication time must be in the future/),
    ).toBeVisible();
    expect(telegramChannelsApi.unifiedImportOutcome).toHaveBeenCalledWith(
      "channel-1",
      "job",
    );

    await pressImport();
    await waitFor(() => expect(retry).toHaveBeenCalledWith("job"));
    expect(telegramChannelsApi.applyUnifiedImportJob).toHaveBeenCalledTimes(1);
  });

  it("takes the job of a lost answer although it has ended meanwhile", async () => {
    vi.mocked(telegramChannelsApi.applyUnifiedImportJob)
      .mockRejectedValueOnce(new Error("Network Error"))
      .mockResolvedValue({ job: job({ status: "SUCCEEDED" }), replayed: true });
    const { onClose } = await startImport();
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(sourceLocked()).toBe("true");
    await previewSettled();
    expect(telegramChannelsApi.previewUnifiedImport).toHaveBeenCalledTimes(1);
    await pressImport();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    const keys = vi
      .mocked(telegramChannelsApi.applyUnifiedImportJob)
      .mock.calls.map((call) => call[3]);
    expect(keys).toEqual([keys[0], keys[0]]);
  });

  it("reads an outcome that did not come instead of importing again", async () => {
    vi.mocked(telegramChannelsApi.applyUnifiedImportJob).mockImplementation(
      async (_channelId, manifest) => {
        vi.mocked(telegramChannelsApi.unifiedImportOutcome)
          .mockRejectedValueOnce(new Error("Network Error"))
          .mockResolvedValue({
            manifest: {
              ...manifest,
              posts: manifest.posts?.map((post) => ({
                ...post,
                imported: true,
              })),
            },
          });
        return { job: job(), replayed: false };
      },
    );
    const { onApplied, finish } = await startImport();
    await screen.findByText(/You may close the window/);
    onApplied.mockRejectedValueOnce(new Error("No lists"));
    vi.mocked(workspaceJobsApi.get).mockResolvedValue(partial);
    await finish(partial);
    expect(await screen.findByText(/nothing is imported twice/)).toBeVisible();
    // Finished deletions would make the unmarked file invalid, and a changed
    // file would create the finished rows again.
    await previewSettled();
    expect(telegramChannelsApi.previewUnifiedImport).toHaveBeenCalledTimes(1);
    expect(sourceLocked()).toBe("true");
    expect(screen.getByDisplayValue("New publication")).toBeDisabled();
    await pressImport();
    await waitFor(() =>
      expect(telegramChannelsApi.unifiedImportOutcome).toHaveBeenCalledTimes(2),
    );
    expect(
      await screen.findByText(/Publication time must be in the future/),
    ).toBeVisible();
    expect(telegramChannelsApi.applyUnifiedImportJob).toHaveBeenCalledTimes(1);
    expect(retry).not.toHaveBeenCalled();
    expect(sourceLocked()).toBe("false");
  });

  it("waits for a job whose lost retry has started it again", async () => {
    vi.mocked(telegramChannelsApi.applyUnifiedImportJob).mockImplementation(
      async (_channelId, manifest) => {
        vi.mocked(telegramChannelsApi.unifiedImportOutcome).mockResolvedValue({
          manifest,
        });
        return { job: job(), replayed: false };
      },
    );
    const { onClose, finish } = await startImport();
    await screen.findByText(/You may close the window/);
    await finish(partial);
    await screen.findByText(/completed with 1 failed/);

    retry.mockRejectedValueOnce(new AxiosError("Network Error"));
    await pressImport();
    expect(await screen.findByText(/nothing is imported twice/)).toBeVisible();
    expect(sourceLocked()).toBe("true");
    vi.mocked(workspaceJobsApi.get).mockResolvedValue(job());
    await finish(job());
    await pressImport();
    await screen.findByText(/You may close the window/);
    await finish(job({ status: "SUCCEEDED" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(telegramChannelsApi.applyUnifiedImportJob).toHaveBeenCalledTimes(1);
  });

  it("imports a corrected file as a new job", async () => {
    vi.mocked(telegramChannelsApi.applyUnifiedImportJob).mockResolvedValue({
      job: job(),
      replayed: false,
    });
    vi.mocked(telegramChannelsApi.unifiedImportOutcome).mockResolvedValue({
      manifest: { version: 1, posts: [] },
    });
    const { finish } = await startImport();
    await screen.findByText(/You may close the window/);
    await finish(partial);
    await screen.findByText(/completed with 1 failed/);
    fireEvent.click(screen.getByRole("button", { name: "Paste valid JSON" }));
    await pressImport();
    await waitFor(() =>
      expect(telegramChannelsApi.applyUnifiedImportJob).toHaveBeenCalledTimes(2),
    );
    expect(retry).not.toHaveBeenCalled();
  });

  it("keeps the file and says why the server refused it", async () => {
    vi.mocked(telegramChannelsApi.applyUnifiedImportJob).mockRejectedValue(
      new AxiosError("failed", undefined, undefined, undefined, {
        status: 400,
        data: { message: "Refused" },
      } as never),
    );
    await startImport();
    expect(await screen.findByRole("alert")).toHaveTextContent("Refused");
    expect(sourceLocked()).toBe("false");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Import" })).toBeEnabled(),
    );
    expect(track).not.toHaveBeenCalled();
  });
});
