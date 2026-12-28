import type { PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@/components/ui/v2/dialog-test";
import type { CrossPromotionPlanKind } from "@telegram-system/shared";
import { authApi, promosApi, telegramAdSalesApi, telegramPublicationSchedulesApi, telegramSystemBotApi, type TelegramChannel } from "@/lib/api";
import { crossPromotionPlansApi } from "@/lib/features/growth/cross-promotion-plans-api";
import { renderWithI18n } from "@/test/render-with-i18n";
import { CrossPromotionPlanModal } from "./cross-promotion-plan-modal";
import { useCrossPromotionDraftState } from "./use-cross-promotion-draft-state";

const design = vi.hoisted(() => ({ v2: false }));
const links = vi.hoisted(() => ({ initial: vi.fn() }));
vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => design.v2 }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/lib/api", async (original) => ({ ...await original<object>(), getTelegramChannelInitialInviteLink: links.initial }));

const channels = ["a", "b"].map((id) => ({ id, title: `Channel ${id}`, adminLinks: [{}] }) as unknown as TelegramChannel);
const slot = { channelId: "a", at: "2026-12-25T09:00:00.000Z" };
const key = (kind: CrossPromotionPlanKind) => `ads:cross-promotion:${kind}:draft:default`;
const stored = (kind: CrossPromotionPlanKind = "DIRECT_MUTUAL") => JSON.parse(localStorage.getItem(key(kind)) ?? '{"drafts":[]}').drafts as { id: string; form: Record<string, unknown> }[];
/** What older builds left behind: only the slot channel, no note of what the window opened with. */
const oldForm = { iconId: null, title: "", publisherMode: "channels", publisherNetworkId: "", publisherIds: ["a"], partnerIds: [], targets: [], post: { title: "", text: "", imageUrls: [], buttonRows: [] },
  date: "2026-12-25", time: "10:00", publisherSettings: { formatIds: {}, times: {} }, partnerSettings: { formatIds: {}, times: {} }, importedChannels: [] };
const oldSlotDraft = JSON.stringify({ version: 3, drafts: [{ id: "old", createdAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-01T10:00:00.000Z", schemaVersion: 1, form: oldForm }] });

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 100)));

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(authApi, "me").mockResolvedValue({ workspace: { timezone: "Europe/Warsaw" }, user: {} } as Awaited<ReturnType<typeof authApi.me>>);
  vi.spyOn(telegramSystemBotApi, "connection").mockResolvedValue({ connected: false } as Awaited<ReturnType<typeof telegramSystemBotApi.connection>>);
  vi.spyOn(telegramAdSalesApi, "searchAdvertisers").mockResolvedValue([]);
  vi.spyOn(telegramAdSalesApi, "listProductsByChannels").mockImplementation(async (ids) =>
    Object.fromEntries(ids.map((id) => [id, [{ id: `${id}-124`, name: "1/24", deleteAfterHours: 24 }]])) as never);
  vi.spyOn(telegramPublicationSchedulesApi, "occurrencesByChannels").mockResolvedValue({});
  vi.spyOn(crossPromotionPlansApi, "listAll").mockResolvedValue([]);
  vi.spyOn(promosApi, "listPage").mockResolvedValue({ items: [], pagination: { hasNextPage: false, totalPages: 1 } } as never);
  links.initial.mockReset().mockImplementation(async (id: string) => [{ id: `l-${id}`, name: `Link ${id}`, url: `https://t.me/+${id}`, telegramChannelId: id, isDefaultForChannel: true }]);
});
afterEach(() => { vi.restoreAllMocks(); });

function openWindow(kind: CrossPromotionPlanKind, from: typeof slot | null = slot) {
  return renderWithI18n(<QueryClientProvider client={client()}>
    <CrossPromotionPlanModal open kind={kind} initial={null} slot={from} mode="create" channels={channels} networks={[]} loading={false} saving={false}
      onClose={vi.fn()} onSubmit={vi.fn()} onSaveDraft={vi.fn()} />
  </QueryClientProvider>);
}

function openState(from: typeof slot | null = slot) {
  const queries = client();
  const wrapper = ({ children }: PropsWithChildren) => <QueryClientProvider client={queries}>{children}</QueryClientProvider>;
  return renderHook(() => useCrossPromotionDraftState({ open: true, initial: null, kind: "DIRECT_MUTUAL", slot: from }), { wrapper });
}

describe("a new promotion opened from a calendar slot", () => {
  it.each([
    ["classic", "DIRECT_MUTUAL"], ["classic", "OWN_CHANNELS"], ["v2", "DIRECT_MUTUAL"], ["v2", "OWN_CHANNELS"],
  ] as const)("leaves no %s %s draft when closed untouched", async (look, kind) => {
    design.v2 = look === "v2";
    const view = openWindow(kind);
    await waitFor(() => expect(telegramAdSalesApi.listProductsByChannels).toHaveBeenCalled());
    // The classic partner side adds its first row by itself and then picks the channel's link.
    if (look === "classic" && kind === "DIRECT_MUTUAL") await waitFor(() => expect(links.initial).toHaveBeenCalled());
    await settle();
    view.unmount();
    expect(stored(kind)).toEqual([]);
  });

  it.each([
    ["removes the slot channel", (state: ReturnType<typeof useCrossPromotionDraftState>) => state.setPublisherIds([])],
    ["changes the slot channel", (state: ReturnType<typeof useCrossPromotionDraftState>) => state.setPublisherIds(["b"])],
    ["changes the day", (state: ReturnType<typeof useCrossPromotionDraftState>) => state.setDate("2026-12-26")],
    ["changes the time", (state: ReturnType<typeof useCrossPromotionDraftState>) => state.setTime("19:00")],
    ["writes the partner", (state: ReturnType<typeof useCrossPromotionDraftState>) => state.setPartnerContact("@partner")],
  ])("keeps the draft when the person %s, also after reopening", async (_, change) => {
    const first = openState();
    await waitFor(() => expect(first.result.current.publisherIds).toEqual(["a"]));
    expect(stored()).toEqual([]);
    act(() => { change(first.result.current); });
    await waitFor(() => expect(stored()).toHaveLength(1));
    expect(first.result.current.meaningful).toBe(true);
    expect(first.result.current.draftValue).not.toHaveProperty("openedWith");
    first.unmount();
    const second = openState(null);
    await waitFor(() => expect(second.result.current.drafts.pendingDrafts).toHaveLength(1));
  });

  it("keeps the person's row when the window fills its link afterwards", async () => {
    const view = openState();
    await waitFor(() => expect(view.result.current.publisherIds).toEqual(["a"]));
    const row = { telegramChannelId: "b", promoId: "", inviteLinkId: "" };
    act(() => view.result.current.setTargets([row]));
    act(() => view.result.current.applyDefault("targets", [row], [{ ...row, inviteLinkId: "l-b" }]));
    await waitFor(() => expect(stored()[0]?.form.targets).toEqual([{ ...row, inviteLinkId: "l-b" }]));
    expect(view.result.current.meaningful).toBe(true);
  });

  it.each([["first", "second"], ["second", "first"]])("keeps the person's second row when the %s link loads before the %s", async (order) => {
    const view = openState();
    await waitFor(() => expect(view.result.current.publisherIds).toEqual(["a"]));
    const row = { telegramChannelId: "a", promoId: "", inviteLinkId: "" };
    act(() => view.result.current.applyDefault("targets", [], [row]));
    act(() => view.result.current.setTargets([row, { ...row, telegramChannelId: "b" }]));
    for (const index of order === "first" ? [0, 1] : [1, 0]) {
      const { targets } = view.result.current;
      act(() => view.result.current.applyDefault("targets", targets,
        targets.map((target, at) => at === index ? { ...target, inviteLinkId: `l-${target.telegramChannelId}` } : target)));
    }
    await waitFor(() => expect(stored()[0]?.form.targets).toEqual([{ ...row, inviteLinkId: "l-a" }, { telegramChannelId: "b", promoId: "", inviteLinkId: "l-b" }]));
    expect(view.result.current.meaningful).toBe(true);
  });

  it.each(["classic", "v2"])("does not remove or change an existing %s draft, also an old empty one", async (look) => {
    design.v2 = look === "v2";
    localStorage.setItem(key("DIRECT_MUTUAL"), oldSlotDraft);
    const view = openWindow("DIRECT_MUTUAL");
    await settle();
    view.unmount();
    // Reading storage fills in missing fields; the draft itself is the same one, not rewritten.
    expect(stored()).toEqual([expect.objectContaining({ id: "old", updatedAt: "2026-12-01T10:00:00.000Z", form: expect.objectContaining(oldForm) })]);
  });

  it("keeps an existing draft as it was after it is continued and closed", async () => {
    localStorage.setItem(key("DIRECT_MUTUAL"), oldSlotDraft);
    const view = openState();
    await waitFor(() => expect(view.result.current.drafts.pendingDrafts).toHaveLength(1));
    act(() => view.result.current.drafts.continueDraft(view.result.current.drafts.pendingDrafts[0]));
    await settle();
    view.unmount();
    expect(stored()).toEqual([expect.objectContaining({ id: "old", form: expect.objectContaining(oldForm) })]);
  });
});

describe("a new mutual promotion in the classic window", () => {
  const place = (day: number, time: string, forVp: boolean, state = "AVAILABLE") => {
    const date = new Date(Date.now() + day * 86_400_000).toISOString().slice(0, 10);
    return { slotId: time, scheduledAt: `${date}T${time}:00.000Z`, title: "", kind: "AD", time, timezone: "UTC", state, ...(forVp ? { forVp } : {}) };
  };
  const chooseChannel = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(await screen.findByText("Channels for partner posts"));
    // The partner side names this channel too; the open menu is the last one on the page.
    await waitFor(() => expect(screen.getAllByText("Channel a")).toHaveLength(2));
    await user.click(screen.getAllByText("Channel a").at(-1)!);
    return screen.findByLabelText("Time for all");
  };

  beforeEach(() => {
    design.v2 = false;
    vi.mocked(authApi.me).mockResolvedValue({ workspace: { timezone: "UTC" }, user: {} } as Awaited<ReturnType<typeof authApi.me>>);
    vi.mocked(telegramPublicationSchedulesApi.occurrencesByChannels).mockResolvedValue({
      a: [place(1, "14:10", true, "OCCUPIED"), place(1, "18:10", false), place(2, "14:10", true), place(2, "18:10", false)],
    } as never);
  });

  it("stands on the nearest free slot kept for mutual promotion", async () => {
    openWindow("DIRECT_MUTUAL", null);
    const time = await chooseChannel(userEvent.setup());
    await waitFor(() => expect(time).toHaveValue("14:10"));
    expect(await screen.findByRole("button", { name: /^14:10/ })).toHaveAttribute("aria-pressed", "true");
    // The 14:10 of tomorrow is taken, so the day moves too.
    await waitFor(() => expect(stored()[0]?.form).toMatchObject({ date: place(2, "14:10", true).scheduledAt.slice(0, 10), time: "14:10" }));
  });

  it("leaves the time a person chose", async () => {
    openWindow("DIRECT_MUTUAL", null);
    const user = userEvent.setup(), time = await chooseChannel(user);
    await waitFor(() => expect(time).toHaveValue("14:10"));
    fireEvent.click(await screen.findByRole("button", { name: /^18:10/ }));
    await settle();
    expect(screen.getByLabelText("Time for all")).toHaveValue("18:10");
    expect(stored()[0]?.form).toMatchObject({ publisherSettings: { times: { a: "18:10" } } });
  });

  it("keeps the day once a time is chosen in the second partner post", async () => {
    const shared = place(3, "14:10", true);
    const all = { a: [place(2, "14:10", true), place(2, "18:10", false), shared], b: [shared] };
    vi.mocked(telegramPublicationSchedulesApi.occurrencesByChannels).mockImplementation(async (ids) =>
      Object.fromEntries(ids.map((id) => [id, all[id as "a" | "b"]])) as never);
    openWindow("DIRECT_MUTUAL", null);
    const user = userEvent.setup(), time = await chooseChannel(user);
    await waitFor(() => expect(time).toHaveValue("14:10"));
    await user.click(screen.getByRole("button", { name: /Add partner post/ }));
    await waitFor(() => expect(screen.getAllByRole("button", { name: /^18:10/ })).toHaveLength(2));
    await user.click(screen.getAllByRole("button", { name: /^18:10/ })[1]);
    // Both channels share only the third day, so an open suggestion would move there.
    await user.click(screen.getAllByText("Channel a")[0]);
    await user.click(screen.getAllByText("Channel b").at(-1)!);
    await settle();
    expect(stored()[0]?.form).toMatchObject({ publisherIds: ["a", "b"], date: place(2, "14:10", true).scheduledAt.slice(0, 10) });
  });
});
