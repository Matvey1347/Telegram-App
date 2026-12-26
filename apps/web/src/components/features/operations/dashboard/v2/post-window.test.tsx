import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiStreamError } from "@/lib/http/api-progress";
import type { DayItem } from "./day-calendar-model";
import { PostWindow } from "./post-window";

const access = vi.hoisted(() => ({ isOwner: true, permissionKeys: [] as string[] }));
const api = vi.hoisted(() => ({ managedPost: vi.fn(), scheduleManagedPost: vi.fn(), deleteUnpublishedManagedPost: vi.fn(), slotDrafts: vi.fn(), replaceScheduledPost: vi.fn() }));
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
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const change = () => screen.getByRole("button", { name: "Move" });
const draft = (id: string) => ({ id, updatedAt: "2026-12-20T09:00:00.000Z", title: id, text: `Text of ${id}`, imageUrls: [], mediaItems: [], buttonRows: null });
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
  api.slotDrafts.mockReset().mockResolvedValue({ drafts: [draft("d1"), draft("d2")], sameTypeSkipped: 0 });
  api.replaceScheduledPost.mockReset().mockResolvedValue({});
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("post window of the day board", () => {
  it("shows the post in short with four actions, the preview only when asked", async () => {
    show();
    expect(await screen.findByText("Green tea at five")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { expanded: false }).map((button) => [button.textContent, !!button.querySelector("svg")])).toEqual([
      ["See the preview", true], ["Change time", true], ["Replace with another post", true], ["Delete post", true],
    ]);
    expect(api.slotDrafts).not.toHaveBeenCalled();
    press("See the preview");
    expect(screen.getAllByText("Green tea at five")).toHaveLength(2);
  });

  it("puts the chosen ready post on the same time", async () => {
    const close = show();
    press("Replace with another post");
    expect(await screen.findByText("Text of d1")).toBeInTheDocument();
    expect(api.slotDrafts).toHaveBeenCalledWith("city", item.at, "p1");
    press("Another one");
    expect(screen.getByText("Text of d2")).toBeInTheDocument();
    press("Replace");
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(api.replaceScheduledPost.mock.calls).toEqual([["city", "p1", { draftId: "d2", draftUpdatedAt: "2026-12-20T09:00:00.000Z", scheduledAt: item.at }]]);
  });

  const refusal = (text: string) => Object.assign(new Error(text), { answered: true });
  const lost = new TypeError("Failed to fetch");
  const here = { status: "SCHEDULED", scheduledAt: item.at };
  const draftState = { status: "DRAFT", scheduledAt: null };
  it.each([
    ["someone else put the same draft here", refusal("Already going out"), here, here, "Already going out"],
    ["it is too late", refusal("The post is about to go out and can no longer be replaced"), draftState, here, "no later than 5 minutes before"],
    ["the answer is lost and the old post is still scheduled", lost, here, here, "not confirmed"],
    ["the answer is lost and nothing took the place yet", lost, draftState, here, "not confirmed"],
    ["the server failed after the cancellation", new ApiStreamError("Bad gateway", { status: 502 }), draftState, here, "not confirmed"],
    ["the answer is lost after a finished replacement", lost, here, draftState, null],
  ])("a replacement when %s", async (_name, error, fresh, old, shown) => {
    api.replaceScheduledPost.mockRejectedValue(error);
    const close = show();
    press("Replace with another post");
    await screen.findByText("Text of d1");
    api.managedPost.mockImplementation(async (_channel: string, id: string) => (id === "d1" ? fresh : old));
    press("Replace");
    if (!shown) return waitFor(() => expect(close).toHaveBeenCalled());
    expect(await screen.findByRole("alert")).toHaveTextContent(shown);
    expect(close).not.toHaveBeenCalled();
  });

  it.each([
    ["REPLACEMENT_UNCONFIRMED: check", false, "not confirmed to go out. Check the channel and the queue"],
    ["NATIVE_SCHEDULE_MISSING", true, "did not go out: it was not found in Telegram"],
  ])("says what to do when the post has the error %s", async (lastError, link, shown) => {
    api.managedPost.mockResolvedValue({ id: "p1", text: "Tea", imageUrls: [], mediaItems: [], lastError });
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent(shown);
    expect(!!screen.queryByRole("link", { name: "Open the post" })).toBe(link);
  });

  it.each([
    ["a refusal, the only draft is gone", refusal("The draft changed"), "gone", "The draft changed"],
    ["a refusal, the list cannot be read", refusal("The draft changed"), "unread", "The draft changed"],
    ["a lost answer, the only draft is gone", lost, "gone", "not confirmed"],
    ["a lost answer, the draft is still listed", lost, "listed", "not confirmed"],
  ])("keeps the reason on the screen after %s", async (_name, error, list, shown) => {
    api.slotDrafts.mockResolvedValue({ drafts: [draft("d1")], sameTypeSkipped: 0 });
    api.replaceScheduledPost.mockRejectedValue(error);
    show();
    press("Replace with another post");
    await screen.findByText("Text of d1");
    api.managedPost.mockResolvedValue(here);
    if (list === "unread") api.slotDrafts.mockRejectedValue(new Error("List failed"));
    else api.slotDrafts.mockResolvedValue({ drafts: list === "gone" ? [] : [draft("d1"), draft("d2")], sameTypeSkipped: 0 });
    press("Replace");
    await waitFor(() => expect(api.slotDrafts).toHaveBeenCalledTimes(2));
    if (list === "unread") await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));
    else if (error !== lost) await screen.findByText("No ready posts.");
    expect((await screen.findAllByRole("alert"))[0]).toHaveTextContent(shown);
    if (error === lost) expect(screen.queryByRole("button", { name: /^(Replace|Another one)$/ })).toBeNull();
  });

  it("says why ready posts with buttons are missing", async () => {
    api.slotDrafts.mockResolvedValue({ drafts: [draft("d1")], sameTypeSkipped: 0, withButtonsSkipped: 2 });
    show();
    press("Replace with another post");
    expect(await screen.findByText("Posts with buttons are not shown (2): they cannot be a replacement.")).toBeInTheDocument();
    cleanup();
    api.slotDrafts.mockResolvedValue({ drafts: [], sameTypeSkipped: 0, withButtonsSkipped: 1 });
    show();
    press("Replace with another post");
    expect(await screen.findByText(/Posts with buttons are not shown \(1\)/)).toBeInTheDocument();
    expect(screen.queryByText("No ready posts.")).toBeNull();
  });

  it("does not offer a replacement without the right to edit posts", () => {
    Object.assign(access, { isOwner: false, permissionKeys: ["posts.schedule"] });
    show();
    expect(screen.getByRole("button", { name: "Change time" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Replace with another post" })).toBeNull();
  });

  it("moves it to any typed time", async () => {
    const close = show();
    expect(await screen.findByText("Green tea at five")).toBeInTheDocument();
    press("Change time");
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
    press("Change time");
    typeTime("17:43");
    fireEvent.click(change());
    expect(await screen.findByRole("alert")).toHaveTextContent("Telegram refused");
    expect(close).not.toHaveBeenCalled();
  });

  it("offers no change for a post that is out, and none without the rights", () => {
    show({ status: "PUBLISHED" } as Partial<DayItem>);
    expect(screen.queryByRole("button", { name: /Change time|Replace|Delete post/ })).toBeNull();
    cleanup();
    Object.assign(access, { isOwner: false, permissionKeys: [] });
    show();
    expect(screen.queryByRole("button", { name: /Change time|Replace|Delete post/ })).toBeNull();
  });

  it("leaves a VP to the VP itself", () => {
    show({ kind: "VP" });
    expect(screen.queryByRole("button", { name: /Change time|Replace|Delete post/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Open the post" })).toHaveAttribute("href", "/telegram-posts/city/editor?postId=p1");
  });
});
