import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import type { TelegramManagedPost } from "@/lib/api";
import { createAppQueryClient } from "@/providers/query-provider";
import { ManagedPostTelegramLink } from "./managed-post-telegram-link";

const mocks = vi.hoisted(() => ({
  pushToast: vi.fn(),
  setUrl: vi.fn(),
  verify: vi.fn(),
  absent: vi.fn(),
  check: vi.fn(),
  access: { edit: true },
}));

vi.mock("./use-posts-access", () => ({ usePostsAccess: () => mocks.access }));

vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast: mocks.pushToast }),
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  telegramChannelsApi: { setManagedPostTelegramUrl: mocks.setUrl, verifyManagedPostTelegramId: mocks.verify, confirmManagedPostNotPublished: mocks.absent, managedPostSendCheck: mocks.check },
  withQuietApiFeedback: (action: () => Promise<unknown>) => action(),
}));
vi.mock("./managed-post-cache", () => ({
  reconcileManagedPost: vi.fn(),
  invalidateManagedPostScheduleReads: vi.fn().mockResolvedValue(undefined),
}));

const post = {
  id: "p1",
  status: "PUBLISHED",
  telegramMessageUrls: [],
  telegramIdVerificationStatus: "UNVERIFIED",
  telegramLinkSource: "AUTO",
  telegramRemoteStatus: "NONE",
  lastError: null,
} as unknown as TelegramManagedPost;

function setup(overrides: Partial<TelegramManagedPost> = {}) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ManagedPostTelegramLink channelId="c1" post={{ ...post, ...overrides }} canManage />
    </QueryClientProvider>,
  );
}

describe("ManagedPostTelegramLink save UX", () => {
  beforeEach(() => mocks.pushToast.mockReset());

  it("keeps the window open and shows one error alert when saving fails", async () => {
    mocks.setUrl.mockRejectedValue(new Error("boom"));
    setup();
    await userEvent.click(screen.getByRole("button", { name: /set or verify/i }));
    await userEvent.type(screen.getByRole("textbox"), "https://t.me/c/1/2");
    await userEvent.click(screen.getByRole("button", { name: "Save link" }));

    await waitFor(() => expect(mocks.pushToast).toHaveBeenCalledTimes(1));
    expect(mocks.pushToast.mock.calls[0][1]).toBe("error");
    expect(screen.getByRole("textbox")).toBeInTheDocument();
    expect(document.querySelector(".bg-red-950\\/20.text-red-100")).toBeNull();
  });

  it("closes the window with one success alert after saving", async () => {
    mocks.setUrl.mockResolvedValue({ ...post, telegramMessageUrls: ["https://t.me/c/1/2"] });
    setup();
    await userEvent.click(screen.getByRole("button", { name: /set or verify/i }));
    await userEvent.type(screen.getByRole("textbox"), "https://t.me/c/1/2");
    await userEvent.click(screen.getByRole("button", { name: "Save link" }));

    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    expect(mocks.pushToast).toHaveBeenCalledTimes(1);
    expect(mocks.pushToast.mock.calls[0][1]).toBe("success");
  });

  it("keeps the window open with one error alert when the check fails", async () => {
    const stored = { ...post, telegramMessageUrls: ["https://t.me/c/1/2"] } as TelegramManagedPost;
    mocks.verify.mockRejectedValue(new Error("nope"));
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ManagedPostTelegramLink channelId="c1" post={stored} canManage />
      </QueryClientProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: /set or verify/i }));
    await userEvent.click(screen.getByRole("button", { name: "Check Telegram ID" }));

    await waitFor(() => expect(mocks.pushToast).toHaveBeenCalledTimes(1));
    expect(mocks.pushToast.mock.calls[0][1]).toBe("error");
    expect(screen.getByRole("textbox")).toBeInTheDocument();
  });

  it.each([
    [true, /can be scheduled again/],
    [undefined, /not verified|Telegram ID/i],
  ])("lets a failed post check the queue and reports a release: %s", async (released, message) => {
    const failed = { ...post, status: "FAILED" } as TelegramManagedPost;
    mocks.verify.mockResolvedValue({ ...failed, scheduleAdmissionReleased: released });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ManagedPostTelegramLink channelId="c1" post={failed} canManage />
      </QueryClientProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: /set or verify/i }));
    await userEvent.click(screen.getByRole("button", { name: "Check Telegram queue" }));

    await waitFor(() => expect(mocks.pushToast).toHaveBeenCalledTimes(1));
    expect(mocks.verify).toHaveBeenCalledWith("c1", "p1");
    expect(mocks.pushToast.mock.calls[0][0]).toMatch(message);
    if (!released)
      expect(mocks.pushToast.mock.calls[0][0]).not.toMatch(/scheduled again/);
  });

  it("lets a person confirm the post is absent once the checks stopped, whatever the last error says", async () => {
    mocks.check.mockResolvedValue({ checksStopped: true });
    mocks.absent.mockResolvedValue({ ...post, status: "FAILED" });
    setup({ status: "FAILED", lastError: "Telegram send outcome is unknown" });
    await userEvent.click(screen.getByRole("button", { name: /set or verify/i }));
    await userEvent.click(await screen.findByRole("button", { name: "Not in the channel" }));
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    expect(mocks.check).toHaveBeenCalledWith("c1", "p1");
    expect(mocks.absent).toHaveBeenCalledWith("c1", "p1");
  });

  it.each([true, false])("opens the link window from a draft only when an earlier send has no answer: %s", async (unconfirmed) => {
    mocks.check.mockReset().mockResolvedValue({ unconfirmed, checksStopped: unconfirmed });
    mocks.absent.mockReset().mockResolvedValue({ ...post, status: "DRAFT" });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ManagedPostTelegramLink channelId="c1" post={{ ...post, status: "DRAFT" }} canManage={false} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(mocks.check).toHaveBeenCalledWith("c1", "p1"));
    if (!unconfirmed) {
      expect(screen.queryByRole("button")).toBeNull();
      return;
    }
    await userEvent.click(await screen.findByRole("button", { name: /set or verify/i }));
    expect(screen.getByRole("textbox")).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: "Not in the channel" }));
    await waitFor(() => expect(mocks.absent).toHaveBeenCalledWith("c1", "p1"));
  });

  it("asks nothing about a draft for a reader who may not edit posts", () => {
    mocks.check.mockReset();
    mocks.access.edit = false;
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ManagedPostTelegramLink channelId="c1" post={{ ...post, status: "DRAFT" }} canManage={false} />
      </QueryClientProvider>,
    );
    mocks.access.edit = true;
    expect(mocks.check).not.toHaveBeenCalled();
  });

  it("does not offer that answer while the checks still run", async () => {
    mocks.check.mockReset().mockResolvedValue({ checksStopped: false });
    setup({ status: "FAILED" });
    await userEvent.click(screen.getByRole("button", { name: /set or verify/i }));
    await waitFor(() => expect(mocks.check).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Not in the channel" })).toBeNull();
  });

  it("takes the answer back after a confirmation and never shows another post's", async () => {
    let absent = false;
    mocks.check.mockReset().mockImplementation(async (_channel: string, id: string) =>
      id === "p1" ? { checksStopped: !absent } : new Promise(() => undefined));
    mocks.absent.mockImplementation(async () => { absent = true; return { ...post, status: "FAILED" }; });
    const client = createAppQueryClient();
    const view = (id: string) => (
      <QueryClientProvider client={client}>
        <ManagedPostTelegramLink channelId="c1" post={{ ...post, id, status: "FAILED" }} canManage />
      </QueryClientProvider>
    );
    const { rerender } = render(view("p1"));
    await userEvent.click(screen.getByRole("button", { name: /set or verify/i }));
    await screen.findByRole("button", { name: "Not in the channel" });
    rerender(view("p2"));
    expect(screen.queryByRole("button", { name: "Not in the channel" })).toBeNull();
    rerender(view("p1"));
    await userEvent.click(await screen.findByRole("button", { name: "Not in the channel" }));
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    await userEvent.click(screen.getByRole("button", { name: /set or verify/i }));
    await screen.findByRole("textbox");
    expect(screen.queryByRole("button", { name: "Not in the channel" })).toBeNull();
  });
});
