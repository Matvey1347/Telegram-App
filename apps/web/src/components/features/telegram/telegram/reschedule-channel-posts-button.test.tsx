import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AxiosError } from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceJob } from "@telegram-system/shared";
import { workspaceJobKeys } from "@/lib/query-keys";
import { TestI18nProvider } from "@/test/render-with-i18n";
import { RescheduleChannelPostsButton } from "./reschedule-channel-posts-button";

const mocks = vi.hoisted(() => ({ ask: vi.fn(), track: vi.fn(), retry: vi.fn() }));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  telegramChannelsApi: { rescheduleChannelPostsJob: mocks.ask },
}));
vi.mock("@/providers/workspace-jobs-provider", () => ({
  useWorkspaceJobs: () => ({ track: mocks.track, retry: mocks.retry }),
}));

const job = (changes: object = {}) =>
  ({ id: "job", kind: "posts.reschedule_channel", status: "RUNNING", canRetry: false, failures: [], ...changes }) as unknown as WorkspaceJob;
const partial = job({
  status: "PARTIAL",
  canRetry: true,
  failures: [
    { stepKey: "a", title: "News post", channel: null, retryable: true, error: { code: "TELEGRAM_POST_RESCHEDULE_FAILED", message: "Original account cannot cancel this schedule" } },
    { stepKey: "b", title: "Morning post", channel: null, retryable: false, error: { code: "TELEGRAM_POST_RETURNED_TO_DRAFT", message: "raw" } },
  ],
});

async function mountAndStart() {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <TestI18nProvider>
        <RescheduleChannelPostsButton channelId="channel-1" channelTitle="News" />
      </TestI18nProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button"));
  fireEvent.click(start());
  return (end: WorkspaceJob) =>
    act(async () => void client.setQueryData(workspaceJobKeys.detail("job"), end));
}
const start = () => screen.getAllByRole("button").at(-1)!;

describe("RescheduleChannelPostsButton", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.ask.mockResolvedValue({ job: job(), replayed: false });
  });

  it("hands the work to the server and may be closed at once", async () => {
    const finish = await mountAndStart();
    expect(await screen.findByText(/close this window/)).toBeVisible();
    expect(mocks.ask).toHaveBeenCalledWith("channel-1", expect.any(String));
    expect(mocks.track).toHaveBeenCalledWith(job());
    fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button")).toBeDisabled();
    await finish(job({ status: "SUCCEEDED" }));
    await waitFor(() => expect(screen.getByRole("button")).toBeEnabled());
  });

  it("closes itself when every post is in order", async () => {
    const finish = await mountAndStart();
    await screen.findByText(/close this window/);
    await finish(job({ status: "SUCCEEDED" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("names each post that needs attention and tries the same job again", async () => {
    mocks.retry.mockResolvedValue(job());
    const finish = await mountAndStart();
    await screen.findByText(/close this window/);
    await finish(partial);
    expect(await screen.findByText("News post")).toBeVisible();
    expect(screen.getByText("Original account cannot cancel this schedule")).toBeVisible();
    expect(screen.getByText("The publication time has passed: the post is a draft again.")).toBeVisible();
    fireEvent.click(start());
    await waitFor(() => expect(mocks.retry).toHaveBeenCalledWith("job"));
    expect(mocks.ask).toHaveBeenCalledTimes(1);
  });

  it("checks the channel anew when a repeat of the job could change nothing", async () => {
    const finish = await mountAndStart();
    await screen.findByText(/close this window/);
    await finish(job({ ...partial, failures: [partial.failures[1]] }));
    await screen.findByText("Morning post");
    fireEvent.click(start());
    await waitFor(() => expect(mocks.ask).toHaveBeenCalledTimes(2));
    expect(mocks.retry).not.toHaveBeenCalled();
  });

  it("checks the channel anew after the window was closed", async () => {
    const finish = await mountAndStart();
    await screen.findByText(/close this window/);
    await finish(partial);
    await screen.findByText("News post");
    fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));
    fireEvent.click(screen.getByRole("button"));
    expect(screen.queryByText("News post")).toBeNull();
    fireEvent.click(start());
    await waitFor(() => expect(mocks.ask).toHaveBeenCalledTimes(2));
    expect(mocks.retry).not.toHaveBeenCalled();
  });

  it("shows why the server refused and lets the person ask again", async () => {
    mocks.ask.mockRejectedValue(new AxiosError("Request failed", "400", undefined, undefined, { status: 400, data: { code: "TELEGRAM_POST_NOTHING_TO_RESCHEDULE", message: "raw" } } as never));
    await mountAndStart();
    expect(await screen.findByRole("alert")).toHaveTextContent("The channel has no scheduled posts.");
    expect(start()).toBeEnabled();
  });
});
