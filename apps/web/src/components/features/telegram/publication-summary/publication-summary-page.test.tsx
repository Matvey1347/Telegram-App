import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { PublicationSummary, PublicationSummaryChannel } from "@telegram-system/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import navigation from "@/i18n/locales/ru/navigation";
import posts from "@/i18n/locales/ru/telegram/posts/common";
import { interpolateTranslation, type TranslationValues } from "@/i18n/types";
import { useChannelOrder } from "@/components/features/operations/dashboard/v2/use-channel-order";
import { PublicationSummaryPage } from "./publication-summary-page";

const reader = { isOwner: false, permissionKeys: ["operations.viewAiUsage"] };
const mocks = vi.hoisted(() => ({ access: {} as object, design: "v2", get: vi.fn(), listOptions: vi.fn(), replace: vi.fn(), push: vi.fn() }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "ws", access: mocks.access } }) }));
// The real hook, wrapped so that one test can stand in for it.
vi.mock("@/components/features/operations/dashboard/v2/use-channel-order", async (original) => {
  const { useChannelOrder: real } = await original<typeof import("@/components/features/operations/dashboard/v2/use-channel-order")>();
  return { useChannelOrder: vi.fn(real) };
});
vi.mock("next/navigation", () => ({ useRouter: () => mocks }));
vi.mock("@/lib/api", () => ({ api: { get: mocks.get }, telegramChannelNetworksApi: { listOptions: mocks.listOptions } }));
vi.mock("@/hooks/use-workspace-timezone", () => ({ useWorkspaceTimezone: () => "Europe/Kyiv" }));
vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance: { design: mocks.design } }) }));
vi.mock("@/components/layout/app-shell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/layout/page-tab-head", () => ({ PageTabHead: () => null }));
vi.mock("@/providers/i18n-provider", () => {
  const catalog: Record<string, string> = { ...navigation, ...posts };
  const i18n = { locale: "ru", t: (key: string, values?: TranslationValues) => interpolateTranslation(catalog[key] ?? key, values) };
  return { useI18n: () => i18n, useOptionalI18n: () => i18n };
});

const channel = (id: string, over: Partial<PublicationSummaryChannel> = {}): PublicationSummaryChannel => ({
  id, title: `Канал ${id}`, photoUrl: null, currentSubscribersCount: 1, canPostMessages: true, isTest: false,
  drafts: 0, scheduledByBot: 0, scheduledByBotUntil: null, scheduledInTelegram: 0, scheduledUnknown: 0, ...over,
});
const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const page = (client: QueryClient) => <QueryClientProvider client={client}><PublicationSummaryPage /></QueryClientProvider>;
const show = (summary: PublicationSummary) => {
  mocks.get.mockResolvedValue({ data: summary });
  return render(page(newClient()));
};
const priced: PublicationSummary = {
  cost: { currency: "USD", days: 30 }, channels: [channel("a", { postCost: { generated: 4, average: "0.05341" } })],
};
const price = /Цена поста|0,0534/;
const rows = async () => (await screen.findAllByRole("listitem")).map((row) => row.textContent);

describe("publications summary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.design = "v2";
    mocks.access = reader;
    mocks.listOptions.mockResolvedValue([]);
  });

  it("keeps the publication switcher on the summary and opens the editor", async () => {
    show({ channels: [channel("a")] });
    expect(await screen.findByRole("link", { name: "Сводка" })).toHaveAttribute("aria-current", "page");
    fireEvent.click(screen.getByRole("button", { name: "Редактор" }));
    expect(mocks.push).toHaveBeenCalledWith("/telegram-posts?postView=editor");
  });

  it("says the stock, the last day of the bot and the price in words of the workspace day", async () => {
    show({
      cost: { currency: "USD", days: 30 },
      channels: [
        // 23:30 UTC on the 2nd is already the 3rd in the workspace.
        channel("a", { currentSubscribersCount: 9, drafts: 7, scheduledByBot: 12, scheduledByBotUntil: new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 2, 23, 30)).toISOString(), postCost: { generated: 4, average: "0.05341" } }),
        channel("b", { currentSubscribersCount: 5, postCost: { generated: 3, average: null } }),
        channel("c", { postCost: { generated: 0, average: null } }),
      ],
    });
    const [first, second, third] = await rows();
    expect(first).toMatch(/Канал aЧерновики 7Через бота 12 до 3 \p{L}+Цена поста, 30 дней 0,0534\s\$/u);
    expect(second).toContain("Черновики нетЧерез бота нетЦена поста, 30 дней не у всех постов есть цена");
    expect(third).toContain("нет данных");
    // Two reads in all: the summary and the networks the order needs.
    expect(mocks.get).toHaveBeenCalledTimes(1);
    expect(mocks.listOptions).toHaveBeenCalledTimes(1);
  });

  it("keeps the order of Today and opens the channel's publications", async () => {
    mocks.listOptions.mockResolvedValue([{ id: "topic", channels: [{ id: "big" }, { id: "small" }] }]);
    show({ channels: [channel("alone", { currentSubscribersCount: 99 }), channel("small"), channel("closed", { canPostMessages: false }), channel("big", { currentSubscribersCount: 50 })] });
    expect((await rows()).map((text) => text?.match(/^(?:\p{Lu}+)?Канал (\w+)Чер/u)?.[1])).toEqual(["big", "small", "alone", "closed"]);
    expect(screen.getAllByRole("listitem").map((row) => row.querySelector("a")?.getAttribute("href"))).toEqual(["big", "small", "alone", undefined].map((id) => id ? `/telegram-posts/${id}/editor` : undefined));
  });

  it("names the posts the bot does not send on a quiet line, and only when there are any", async () => {
    show({ channels: [
      channel("a", { currentSubscribersCount: 9, scheduledInTelegram: 12 }),
      channel("b", { currentSubscribersCount: 5, scheduledInTelegram: 1, scheduledUnknown: 5 }),
      channel("c"),
    ] });
    const [first, second, third] = await rows();
    expect(first).toMatch(/Через бота нет ещё 12 в самом Telegram$/);
    expect(second).toMatch(/Через бота нет ещё 1 в самом Telegram · ещё 5 без отправителя$/);
    expect(third).toMatch(/Через бота нет$/);
  });

  it("takes the order from the hook Today uses", async () => {
    const shared = vi.mocked(useChannelOrder);
    const real = shared.getMockImplementation()!;
    shared.mockImplementation(((channels: PublicationSummaryChannel[]) => ({ channels: [...channels].reverse(), settling: false })) as typeof useChannelOrder);
    try {
      show({ channels: [channel("a", { currentSubscribersCount: 9 }), channel("b", { currentSubscribersCount: 5 }), channel("c")] });
      expect((await rows()).map((text) => text?.match(/Канал (\w)/)?.[1])).toEqual(["c", "b", "a"]);
    } finally { shared.mockImplementation(real); }
  });

  it("keeps test channels from changing the order of the channels on Today", async () => {
    mocks.listOptions.mockResolvedValue([
      { id: "a", channels: [{ id: "x" }, { id: "test" }] },
      { id: "b", channels: [{ id: "y" }] },
    ]);
    show({ channels: [channel("x", { currentSubscribersCount: 100 }), channel("test", { currentSubscribersCount: 1000, isTest: true }), channel("y", { currentSubscribersCount: 500 })] });
    expect((await rows()).map((text) => text?.match(/Канал (\w+)/)?.[1])).toEqual(["y", "x", "test"]);
  });

  it("hides the prices once the right is taken away, also when the refresh fails", async () => {
    const client = newClient();
    mocks.get.mockResolvedValue({ data: priced });
    const view = render(page(client));
    expect((await rows())[0]).toMatch(price);
    // The right goes while the page is open and the server cannot be reached.
    mocks.access = { isOwner: false, permissionKeys: [] };
    mocks.get.mockRejectedValue(new Error("offline"));
    view.rerender(page(client));
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.queryByText(price)).toBeNull();
    // A later visit: nothing of the priced answer was kept.
    view.unmount();
    render(page(client));
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.queryByText(price)).toBeNull();
    // An answer that still carries prices is not shown without the right either.
    mocks.get.mockResolvedValue({ data: priced });
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    expect((await rows())[0]).not.toMatch(price);
    expect(screen.queryByText(price)).toBeNull();
  });

  it("drops the prices when a refresh fails, and keeps none for the next visit", async () => {
    const client = newClient();
    mocks.get.mockResolvedValue({ data: priced });
    const view = render(page(client));
    expect((await rows())[0]).toMatch(price);
    // The browser still believes in the right, but the server may already refuse the price.
    mocks.get.mockRejectedValue(new Error("offline"));
    await act(() => client.invalidateQueries());
    await waitFor(() => expect(screen.queryByText(price)).toBeNull());
    expect((await rows())[0]).toContain("Канал a");
    view.unmount();
    await waitFor(() => expect(client.getQueryCache().findAll({ queryKey: ["telegram-channels", "publication-summary"] })).toHaveLength(0));
    render(page(client));
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.queryByText(price)).toBeNull();
  });

  it.each([["kept", reader], ["taken away", { isOwner: false, permissionKeys: [] }]])("shows no price offline with the right %s", async (_, access) => {
    const client = newClient();
    mocks.get.mockResolvedValue({ data: priced });
    const view = render(page(client));
    expect((await rows())[0]).toMatch(price);
    try {
      act(() => onlineManager.setOnline(false));
      mocks.access = access;
      view.rerender(page(client));
      // The refresh waits for the network, so nothing fails and nothing replaces the answer.
      act(() => { void client.invalidateQueries(); });
      await waitFor(() => expect(screen.queryByText(price)).toBeNull());
    } finally { act(() => onlineManager.setOnline(true)); }
  });

  it("keeps the rows in place when a refresh changes the subscribers", async () => {
    const client = newClient();
    const summary = (a: number, b: number) => ({ data: { channels: [channel("a", { currentSubscribersCount: a }), channel("b", { currentSubscribersCount: b, drafts: b })] } });
    mocks.get.mockResolvedValue(summary(9, 5));
    render(page(client));
    const names = async () => (await rows()).map((text) => text?.match(/Канал (\w)/)?.[1]);
    expect(await names()).toEqual(["a", "b"]);
    mocks.get.mockResolvedValue(summary(9, 50));
    await act(() => client.invalidateQueries());
    await waitFor(async () => expect((await rows())[1]).toContain("Черновики 50"));
    expect(await names()).toEqual(["a", "b"]);
  });

  it("has no price column when the server sends no price", async () => {
    show({ channels: [channel("a")] });
    await rows();
    expect(screen.queryByText(/Цена поста/)).toBeNull();
  });

  it("offers to retry after an error and says when there are no channels", async () => {
    mocks.get.mockRejectedValueOnce(new Error("offline"));
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><PublicationSummaryPage /></QueryClientProvider>);
    expect(await screen.findByRole("alert")).toHaveTextContent("Не удалось загрузить сводку.");
    mocks.get.mockResolvedValue({ data: { channels: [] } });
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    expect(await screen.findByText("Каналов пока нет")).toBeVisible();
  });

  it("leaves the classic design to the publications page", async () => {
    mocks.design = "classic";
    show({ channels: [channel("a")] });
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/telegram-posts"));
    expect(mocks.get).not.toHaveBeenCalled();
  });
});
