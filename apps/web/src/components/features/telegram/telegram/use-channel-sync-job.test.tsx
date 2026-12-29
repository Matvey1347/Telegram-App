import type { PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { workspaceJobKeys } from "@/lib/query-keys";
import { useChannelSyncJob } from "./use-channel-sync-job";

const api = vi.hoisted(() => ({
  sync: vi.fn(),
  outcome: vi.fn(),
  pushToast: vi.fn(),
  track: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  telegramChannelsApi: {
    syncChannelJob: api.sync,
    channelSyncOutcome: api.outcome,
  },
}));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast: api.pushToast }),
}));
vi.mock("@/providers/workspace-jobs-provider", () => ({
  useWorkspaceJobs: () => ({ track: api.track }),
}));

const job = { id: "job-1", status: "QUEUED" };
const outcome = {
  status: "partial",
  steps: [{ step: "invite_links", status: "failed" }],
  publicInfo: { updated: false, subscribersCount: null, reason: null },
  historical: { imported: 2, updated: 3 },
  postsMetricsSync: { syncedPosts: 0 },
  olderPostsBackfill: { syncedPosts: 0 },
  channelStatsSync: { success: false, pointsUpserted: 0, snapshot: null },
  managedPosts: 0,
};

function setup() {
  const client = new QueryClient();
  const onAdmitted = vi.fn();
  const onOutcome = vi.fn();
  const view = renderHook(() => useChannelSyncJob({ onAdmitted, onOutcome }), {
    wrapper: ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  const start = () =>
    act(() =>
      view.result.current
        .mutateAsync({ channelId: "c1", payload: { postLimit: 75 } })
        .then(() => undefined, () => undefined),
    );
  // What the shared job layer reads while the job runs.
  const finish = () =>
    act(async () => {
      client.setQueryData(workspaceJobKeys.detail("job-1"), {
        ...job,
        status: "PARTIAL",
      });
    });
  return { ...view, onAdmitted, onOutcome, start, finish };
}

describe("useChannelSyncJob", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.sync.mockResolvedValue({ job, replayed: false });
    api.outcome.mockResolvedValue(outcome);
  });

  it("lets the page go once the job is accepted and tells later what it brought", async () => {
    const h = setup();
    await h.start();
    expect(api.sync).toHaveBeenCalledExactlyOnceWith(
      "c1",
      { postLimit: 75 },
      expect.any(String),
    );
    expect(api.track).toHaveBeenCalledWith(job);
    expect(h.onAdmitted).toHaveBeenCalledOnce();
    expect(api.outcome).not.toHaveBeenCalled();

    await h.finish();
    await waitFor(() => expect(h.onOutcome).toHaveBeenCalledWith(outcome));
    expect(api.outcome).toHaveBeenCalledExactlyOnceWith("c1", "job-1");
    expect(api.pushToast).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("added 2, updated 3"),
      "info",
      8000,
    );
  });

  it("says nothing on a page that was left", async () => {
    const h = setup();
    await h.start();
    h.unmount();
    await h.finish();
    expect(api.outcome).not.toHaveBeenCalled();
    expect(api.pushToast).not.toHaveBeenCalled();
  });

  it("keeps the window open and says why the job was refused", async () => {
    api.sync.mockRejectedValue(
      Object.assign(new Error("refused"), {
        isAxiosError: true,
        response: {
          status: 409,
          data: { code: "SYNC_BUSY", message: "The channel is being read" },
        },
      }),
    );
    const h = setup();
    await h.start();
    expect(h.onAdmitted).not.toHaveBeenCalled();
    expect(api.pushToast).toHaveBeenCalledWith(
      "The channel is being read",
      "error",
    );
  });
});
