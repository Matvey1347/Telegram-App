import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlacePostWindow } from "./place-post-window";

const api = vi.hoisted(() => ({ slotDrafts: vi.fn(), scheduleManagedPost: vi.fn() }));
vi.mock("@/providers/i18n-provider", () => ({
  useOptionalI18n: () => null,
  useI18n: () => ({ t: (key: string) => key, locale: "en", ensureNamespaces: async () => undefined }),
}));
vi.mock("@/lib/api", () => ({ telegramChannelsApi: api }));

const at = "2026-12-22T18:30:00.000Z";
const draft = (id: string) => ({ id, title: id, text: `Text of ${id}`, imageUrls: [], mediaItems: [], buttonRows: null });
const drafts: Record<string, string[]> = { city: ["c1", "c2"], sea: ["s1"], hill: [] };
function show() {
  const close = vi.fn();
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <PlacePostWindow slot={{ channelId: "city", at }} items={[]} days={["2026-12-22"]} timezone="UTC" ru={false} close={close}
      channels={["city", "sea", "hill"].map((id) => ({ id, title: id.toUpperCase() }))} />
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
});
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
    expect(api.scheduleManagedPost.mock.calls).toEqual([["city", "c2", at]]);
  });

  it("adds channels, says which has nothing and places the rest", async () => {
    show();
    await screen.findByText("Text of c1");
    press("+ SEA");
    press("+ HILL");
    expect(await screen.findByText("Text of s1")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "HILL" })).getByText("No ready draft.")).toBeInTheDocument();
    press("Place (2)");
    await waitFor(() => expect(api.scheduleManagedPost.mock.calls).toEqual([["city", "c1", at], ["sea", "s1", at]]));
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
    expect(api.scheduleManagedPost.mock.calls).toEqual([["sea", "s1", at]]);
  });
});
