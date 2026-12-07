import { fireEvent, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AxiosError } from "axios";
import type { TelegramRescheduleBatchOperation } from "@telegram-system/shared";
import { renderWithI18n } from "@/test/render-with-i18n";
import { accountKeys } from "@/lib/query-keys";
import { AppShellWorkspaceContext } from "@/providers/app-shell-workspace";
import { RescheduleChannelPostsButton } from "./reschedule-channel-posts-button";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  invalidate: vi.fn(),
}));
vi.mock("@/lib/http/api-client", async (original) => ({
  ...(await original<typeof import("@/lib/http/api-client")>()),
  api: { get: mocks.get, post: mocks.post },
}));
vi.mock("./managed-post-cache", () => ({
  invalidateManagedPostScheduleReads: mocks.invalidate,
}));
const scope = { workspaceId: "workspace", actorId: "actor" };
const path = "/telegram-channels/channel-1/managed-posts/reschedule-operations";
const time = "2026-12-08T00:00:00.000Z";
const queued: TelegramRescheduleBatchOperation = {
  id: "operation-1",
  channelId: "channel-1",
  clientCommandId: "fixture",
  status: "PENDING",
  total: 72,
  completed: 0,
  successful: 0,
  failed: 0,
  uncertain: 0,
  rescheduledCount: 0,
  returnedToDraftCount: 0,
  alreadyPublishedCount: 0,
  locallyScheduledCount: 0,
  nativelyScheduledCount: 0,
  canCancel: true,
  items: [],
  createdAt: time,
  updatedAt: time,
};
const completed: TelegramRescheduleBatchOperation = {
  ...queued,
  status: "SUCCESS",
  completed: 72,
  successful: 72,
  nativelyScheduledCount: 72,
  canCancel: false,
  updatedAt: "2026-12-08T00:00:10.000Z",
  items: Array.from({ length: 72 }, (_, index) => ({
    postId: `post-${index}`,
    title: `Confirmed ${index}`,
    status: "SUCCESS",
    originalScheduledAt: time,
    originalMessageIds: [String(index + 100)],
    resultMessageIds: [String(index + 100)],
    resultStage: "NATIVE_SCHEDULE_PRESERVED",
  })),
};

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  client.setQueryData(accountKeys.shell(), { id: scope.actorId });
  const view = renderWithI18n(
    <QueryClientProvider client={client}>
      <AppShellWorkspaceContext.Provider
        value={{
          workspaceId: scope.workspaceId,
          availableWorkspaces: [],
          onSwitchWorkspace: async () => undefined,
        }}
      >
        <RescheduleChannelPostsButton
          channelId="channel-1"
          channelTitle="News"
        />
      </AppShellWorkspaceContext.Provider>
    </QueryClientProvider>,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Reschedule all scheduled posts" }),
  );
  return view;
}
function submit() {
  fireEvent.click(
    screen
      .getAllByRole("button", { name: "Reschedule all scheduled posts" })
      .at(-1)!,
  );
}

describe("Durable channel reschedule dialog", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    mocks.invalidate.mockResolvedValue(undefined);
  });

  it("restores the accepted batch and its results after a lost response and remount without another POST", async () => {
    let receipt: TelegramRescheduleBatchOperation | undefined;
    mocks.get.mockImplementation(async (url: string) => ({
      data:
        url === path ? (receipt ? [{ ...receipt, items: [] }] : []) : receipt,
    }));
    mocks.post.mockImplementationOnce(async (_url, input) => {
      receipt = { ...queued, clientCommandId: input.clientCommandId };
      throw new AxiosError("lost response");
    });
    const first = mount();
    await waitFor(() =>
      expect(
        screen
          .getAllByRole("button", { name: "Reschedule all scheduled posts" })
          .at(-1),
      ).toBeEnabled(),
    );
    submit();
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));
    expect(mocks.post).toHaveBeenCalledWith(
      path,
      expect.objectContaining({ clientCommandId: expect.any(String) }),
      expect.objectContaining({ expectedScope: scope }),
    );
    first.unmount();
    receipt = { ...completed, clientCommandId: receipt!.clientCommandId };
    mount();
    expect(await screen.findByText("Confirmed 71")).toBeVisible();
    expect(
      screen.getAllByText("Already scheduled in Telegram; left unchanged"),
    ).toHaveLength(72);
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "72",
    );
    expect(mocks.post).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(mocks.invalidate).toHaveBeenCalledTimes(1));
  });

  it("shows an active persisted batch, permits closing and never starts an overlapping batch", async () => {
    const running = {
      ...queued,
      status: "RUNNING",
      canCancel: false,
      completed: 36,
      successful: 36,
    };
    mocks.get.mockImplementation(async (url) => ({
      data: url === path ? [running] : running,
    }));
    const view = mount();
    expect(await screen.findByText("Rescheduling publications")).toBeVisible();
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "36",
    );
    expect(
      screen
        .getAllByRole("button", { name: "Reschedule all scheduled posts" })
        .at(-1),
    ).toBeDisabled();
    view.unmount();
    mount();
    expect(await screen.findByText("Rescheduling publications")).toBeVisible();
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("reads saved outcomes beyond the first hundred without another admission", async () => {
    const large = {
      ...completed,
      total: 101,
      completed: 101,
      successful: 101,
      items: Array.from({ length: 100 }, (_, index) => ({
        ...completed.items[0],
        postId: `item-${index}`,
        title: `Item ${index}`,
      })),
    };
    mocks.get.mockImplementation(async (url) => ({
      data:
        url === path
          ? [{ ...large, items: [] }]
          : url.endsWith("?offset=100")
            ? {
                ...large,
                items: [
                  { ...large.items[0], postId: "item-100", title: "Item 100" },
                ],
              }
            : large,
    }));
    mount();
    expect(await screen.findByText("Item 99")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Item 100")).toBeVisible();
    expect(mocks.get).toHaveBeenCalledWith(
      `${path}/operation-1?offset=100`,
      expect.objectContaining({ expectedScope: scope }),
    );
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("keeps an uncertain result separate from a confirmed failure and checks status without repeating a mutation", async () => {
    const partial = {
      ...completed,
      status: "PARTIAL",
      successful: 70,
      failed: 1,
      uncertain: 1,
      nativelyScheduledCount: 70,
      items: [
        {
          ...completed.items[0],
          status: "UNKNOWN",
          title: "Uncertain publication",
          resultStage: "FAILED",
        },
        {
          ...completed.items[1],
          status: "FAILED",
          title: "Failed publication",
          resultStage: "FAILED",
        },
      ],
    };
    mocks.get.mockImplementation(async (url) => ({
      data: url === path ? [{ ...partial, items: [] }] : partial,
    }));
    mount();
    expect(await screen.findByText("Uncertain publication")).toBeVisible();
    expect(screen.getByText("Telegram confirmation required")).toBeVisible();
    expect(
      screen.getByText("1 publications require Telegram confirmation."),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Check status" }));
    await waitFor(() =>
      expect(mocks.get).toHaveBeenCalledWith(
        `${path}/operation-1`,
        expect.objectContaining({ expectedScope: scope }),
      ),
    );
    expect(mocks.post).not.toHaveBeenCalled();
  });
});
