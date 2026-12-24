import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { telegramPostKeys } from "@/lib/query-keys";
import { ResetChannelScheduledPostsButton } from "./reset-channel-scheduled-posts-button";

const { resetScheduled, pushToast } = vi.hoisted(() => ({
  resetScheduled: vi.fn(),
  pushToast: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  telegramChannelsApi: {
    resetChannelScheduledPostsToDrafts: resetScheduled,
  },
}));

vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast }),
}));

describe("ResetChannelScheduledPostsButton", () => {
  beforeEach(() => {
    resetScheduled.mockReset();
    pushToast.mockReset();
  });

  it("uses the same 17px icon size as the other channel menu actions", () => {
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <ResetChannelScheduledPostsButton
          channelId="channel-1"
          channelTitle="Mentor"
          presentation="menu"
        />
      </QueryClientProvider>,
    );

    const action = screen.getByRole("menuitem", {
      name: "Return selected scheduled posts to drafts",
    });
    expect(action.querySelector("svg")).toHaveAttribute("width", "17");
    expect(action.querySelector("svg")).toHaveAttribute("height", "17");
  });

  it("requires confirmation before resetting the selected channel", async () => {
    resetScheduled.mockResolvedValue({
      action: "RESET_CHANNEL_SCHEDULED_TO_DRAFT",
      channelId: "channel-1",
      remoteScheduledDeletedCount: 3,
      postsReturnedToDraftCount: 2,
      postIds: ["post-1", "post-2"],
    });
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const onCompleted = vi.fn();
    render(
      <QueryClientProvider client={client}>
        <ResetChannelScheduledPostsButton
          channelId="channel-1"
          channelTitle="Mentor"
          postIds={["post-1", "post-2"]}
          onCompleted={onCompleted}
        />
      </QueryClientProvider>,
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Return selected scheduled posts to drafts",
      }),
    );
    expect(resetScheduled).not.toHaveBeenCalled();
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Return selected scheduled posts to drafts",
      }),
    );

    await waitFor(() =>
      expect(resetScheduled).toHaveBeenCalledWith("channel-1", ["post-1", "post-2"]),
    );
    await waitFor(() => expect(onCompleted).toHaveBeenCalled());
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: telegramPostKeys.managedLists("channel-1"),
    });
    expect(pushToast).toHaveBeenCalledWith(
      "Deleted 3 scheduled Telegram messages and returned 2 posts to drafts.",
      "success",
      7000,
    );
  });

  it("keeps the confirmation recoverable when Telegram rejects the reset", async () => {
    resetScheduled.mockRejectedValue(new Error("Telegram account is blocked"));
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <ResetChannelScheduledPostsButton
          channelId="channel-1"
          channelTitle="Mentor"
        />
      </QueryClientProvider>,
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Return selected scheduled posts to drafts",
      }),
    );
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Return selected scheduled posts to drafts",
      }),
    );

    await waitFor(() =>
      expect(pushToast).toHaveBeenCalledWith(
        "Could not return scheduled posts to drafts",
        "error",
        7000,
      ),
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});

describe("ResetChannelScheduledPostsButton confirmation UX", () => {
  const confirm = () =>
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Return selected scheduled posts to drafts",
    });
  const setup = () => {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ResetChannelScheduledPostsButton channelId="channel-1" channelTitle="Mentor" />
      </QueryClientProvider>,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Return selected scheduled posts to drafts" }),
    );
  };

  it("shows the body loader with a disabled footer, then closes on success", async () => {
    let release: (value: unknown) => void = () => undefined;
    resetScheduled.mockReturnValue(new Promise((resolve) => { release = resolve; }));
    setup();
    fireEvent.click(confirm());
    await waitFor(() => expect(document.querySelector("[data-modal-loader]")).not.toBeNull());
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" })).toBeDisabled();
    release({ results: [], remoteScheduledDeletedCount: 1, postsReturnedToDraftCount: 1 });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("keeps the confirmation open without a loader when the reset fails", async () => {
    resetScheduled.mockRejectedValue(new Error("blocked"));
    setup();
    fireEvent.click(confirm());
    await waitFor(() =>
      expect(pushToast).toHaveBeenCalledWith(expect.any(String), "error", 7000),
    );
    await waitFor(() => expect(document.querySelector("[data-modal-loader]")).toBeNull());
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(confirm()).toBeEnabled();
  });
});
