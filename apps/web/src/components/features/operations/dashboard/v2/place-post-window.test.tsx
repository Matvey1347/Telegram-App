import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlacePostWindow } from "./place-post-window";

const api = vi.hoisted(() => ({ slotDrafts: vi.fn(), scheduleManagedPost: vi.fn(), managedPost: vi.fn() }));
vi.mock("@/providers/i18n-provider", () => ({
  useOptionalI18n: () => null,
  useI18n: () => ({ t: (key: string) => key, locale: "en", ensureNamespaces: async () => undefined }),
}));
vi.mock("@/lib/api", () => ({ telegramChannelsApi: api }));

const at = "2026-12-22T18:30:00.000Z";
const seen = "2026-12-20T09:00:00.000Z";
const draft = (id: string) => ({ id, updatedAt: seen, title: id, text: `Text of ${id}`, imageUrls: [], mediaItems: [], buttonRows: null });
const drafts: Record<string, string[]> = { city: ["c1", "c2"], sea: ["s1"], hill: [] };
function show(over: Partial<Parameters<typeof PlacePostWindow>[0]> = {}) {
  const close = vi.fn();
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <PlacePostWindow slot={{ channelId: "city", at }} items={[]} days={["2026-12-22"]} timezone="UTC" ru={false} close={close}
      channels={["city", "sea", "hill"].map((id) => ({ id, title: id.toUpperCase() }))} {...over} />
  </QueryClientProvider>);
  return close;
}
const press = (name: RegExp | string) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-22T11:00:00.000Z"));
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  api.slotDrafts.mockReset().mockImplementation(async (id: string) => ({ drafts: drafts[id].map(draft), sameTypeSkipped: 0 }));
  api.scheduleManagedPost.mockReset().mockResolvedValue({});
  api.managedPost.mockReset().mockResolvedValue({ status: "DRAFT", scheduledAt: null });
});

const sent = (channelId: string, id: string, slotId?: string) => [channelId, id, at, undefined, false, slotId, undefined, seen];
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("placing a post from a free slot", () => {
  it("shows the offered draft, takes another one and puts it on the slot", async () => {
    const close = show();
    expect(await screen.findByText("Text of c1")).toBeInTheDocument();
    expect(api.scheduleManagedPost).not.toHaveBeenCalled();
    press("Another one");
    expect(screen.getByText("Text of c2")).toBeInTheDocument();
    press("Place");
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(api.scheduleManagedPost.mock.calls).toEqual([sent("city", "c2")]);
  });

  it("adds channels, says which has nothing and places the rest", async () => {
    show();
    await screen.findByText("Text of c1");
    press("+ SEA");
    press("+ HILL");
    expect(await screen.findByText("Text of s1")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "HILL" })).getByText("No ready draft.")).toBeInTheDocument();
    press("Place (2)");
    await waitFor(() => expect(api.scheduleManagedPost.mock.calls).toEqual([sent("city", "c1"), sent("sea", "s1")]));
  });

  it("keeps a refused channel for another try and does not place the others twice", async () => {
    api.scheduleManagedPost.mockImplementation(async (id: string) => { if (id === "sea") throw new Error("No rights in SEA"); });
    const close = show();
    await screen.findByText("Text of c1");
    press("+ SEA");
    await screen.findByText("Text of s1");
    press("Place (2)");
    expect(await screen.findByRole("alert")).toHaveTextContent("No rights in SEA");
    expect(close).not.toHaveBeenCalled();
    api.scheduleManagedPost.mockReset().mockResolvedValue({});
    press("Place");
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(api.scheduleManagedPost.mock.calls).toEqual([sent("sea", "s1")]);
  });

  it("does not send another draft when the answer for the first one was lost", async () => {
    api.scheduleManagedPost.mockRejectedValue(new Error("Network lost"));
    api.managedPost.mockRejectedValueOnce(new Error("Network lost")).mockResolvedValue({ status: "SCHEDULED", scheduledAt: at });
    const close = show();
    await screen.findByText("Text of c1");
    press("Place");
    expect(await screen.findByRole("alert")).toHaveTextContent("Network lost");
    press("Place");
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(api.scheduleManagedPost).toHaveBeenCalledTimes(1);
  });

  it("leaves a taken channel out and names the slot of a free one", async () => {
    const row = (slotId: string, state: "AVAILABLE" | "OCCUPIED") =>
      ({ slotId, scheduledAt: at, state, title: "", kind: "AD" as const, time: "18:30", timezone: "UTC" });
    show({ slots: { city: [row("slot-city", "AVAILABLE")], sea: [row("slot-sea", "OCCUPIED")] } });
    await screen.findByText("Text of c1");
    press("+ SEA");
    expect(within(screen.getByRole("region", { name: "SEA" })).getByText("This time is already taken here.")).toBeInTheDocument();
    press("Place");
    await waitFor(() => expect(api.scheduleManagedPost.mock.calls).toEqual([sent("city", "c1", "slot-city")]));
  });
});
