import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DayItem } from "./day-calendar-model";
import { PostWindow } from "./post-window";

const access = vi.hoisted(() => ({ isOwner: true, permissionKeys: [] as string[] }));
const api = vi.hoisted(() => ({ managedPost: vi.fn(), scheduleManagedPost: vi.fn(), deleteUnpublishedManagedPost: vi.fn() }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "ws", access } }) }));
vi.mock("@/providers/i18n-provider", () => ({ useOptionalI18n: () => null, useI18n: () => ({ t: (key: string) => key, locale: "en", ensureNamespaces: async () => undefined }) }));
vi.mock("@/lib/api", () => ({ telegramChannelsApi: api, telegramAdSalesApi: {} }));

const item: DayItem = { id: "p1", channelId: "city", managedPostId: "p1", title: "Tea", kind: "CONTENT", status: "SCHEDULED", at: "2026-12-22T15:00:00.000Z" };
function show(over: Partial<DayItem> = {}) {
  const close = vi.fn();
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <PostWindow item={{ ...item, ...over } as DayItem} channel={{ title: "City" }} timezone="UTC" now={new Date()} ru={false} close={close} />
  </QueryClientProvider>);
  return close;
}
const change = () => screen.getByRole("button", { name: "Change time" });
const typeTime = (value: string) => fireEvent.change(screen.getByLabelText("Time"), { target: { value } });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-22T11:00:00.000Z"));
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  Object.assign(access, { isOwner: true, permissionKeys: [] });
  api.managedPost.mockReset().mockResolvedValue({ id: "p1", text: "Green tea at five", imageUrls: [], mediaItems: [] });
  api.scheduleManagedPost.mockReset().mockResolvedValue({});
  api.deleteUnpublishedManagedPost.mockReset().mockResolvedValue({});
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("post window of the day board", () => {
  it("shows the post and moves it to any typed time", async () => {
    const close = show();
    expect(await screen.findByText("Green tea at five")).toBeInTheDocument();
    expect(change()).toBeDisabled();
    typeTime("10:00");
    expect(change()).toBeDisabled();
    typeTime("17:43");
    fireEvent.click(change());
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(api.scheduleManagedPost).toHaveBeenCalledWith("city", "p1", "2026-12-22T17:43:00.000Z");
  });

  it("deletes only after a second press", async () => {
    const close = show();
    fireEvent.click(screen.getByRole("button", { name: "Delete post" }));
    expect(api.deleteUnpublishedManagedPost).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(api.deleteUnpublishedManagedPost).toHaveBeenCalledWith("city", "p1");
  });

  it("stays open and says why when the move is refused", async () => {
    api.scheduleManagedPost.mockRejectedValue(new Error("Telegram refused"));
    const close = show();
    typeTime("17:43");
    fireEvent.click(change());
    expect(await screen.findByRole("alert")).toHaveTextContent("Telegram refused");
    expect(close).not.toHaveBeenCalled();
  });

  it("offers no change for a post that is out, and none without the rights", () => {
    show({ status: "PUBLISHED" } as Partial<DayItem>);
    expect(screen.queryByRole("button", { name: /Change time|Delete post/ })).toBeNull();
    cleanup();
    Object.assign(access, { isOwner: false, permissionKeys: [] });
    show();
    expect(screen.queryByRole("button", { name: /Change time|Delete post/ })).toBeNull();
  });

  it("leaves a VP to the VP itself", () => {
    show({ kind: "VP" });
    expect(screen.queryByRole("button", { name: /Change time|Delete post/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Open the post" })).toHaveAttribute("href", "/telegram-posts/city/editor?postId=p1");
  });
});
