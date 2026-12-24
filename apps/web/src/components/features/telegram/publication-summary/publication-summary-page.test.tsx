import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { PublicationSummary, PublicationSummaryChannel } from "@telegram-system/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import navigation from "@/i18n/locales/ru/navigation";
import posts from "@/i18n/locales/ru/telegram/posts/common";
import { interpolateTranslation, type TranslationValues } from "@/i18n/types";
import { PublicationSummaryPage } from "./publication-summary-page";

const mocks = vi.hoisted(() => ({ design: "v2", get: vi.fn(), listOptions: vi.fn(), replace: vi.fn() }));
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
  id, title: `Канал ${id}`, photoUrl: null, currentSubscribersCount: 1, canPostMessages: true,
  drafts: 0, scheduledByBot: 0, scheduledByBotUntil: null, scheduledInTelegram: 0, scheduledUnknown: 0, ...over,
});
const show = (summary: PublicationSummary) => {
  mocks.get.mockResolvedValue({ data: summary });
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><PublicationSummaryPage /></QueryClientProvider>,
  );
};
const rows = async () => (await screen.findAllByRole("listitem")).map((row) => row.textContent);

describe("publications summary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.design = "v2";
    mocks.listOptions.mockResolvedValue([]);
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
    expect(mocks.get).toHaveBeenCalledTimes(1);
  });

  it("keeps the order of Today and opens the channel's publications", async () => {
    mocks.listOptions.mockResolvedValue([{ id: "topic", channels: [{ id: "big" }, { id: "small" }] }]);
    show({ channels: [channel("alone", { currentSubscribersCount: 99 }), channel("small"), channel("closed", { canPostMessages: false }), channel("big", { currentSubscribersCount: 50 })] });
    expect((await rows()).map((text) => text?.match(/^(?:\p{Lu}+)?Канал (\w+)Чер/u)?.[1])).toEqual(["big", "small", "alone", "closed"]);
    expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["big", "small", "alone"].map((id) => `/telegram-posts/${id}/editor`));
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
    fireEvent.click(screen.getByRole("button"));
    expect(await screen.findByText("Каналов пока нет")).toBeVisible();
  });

  it("leaves the classic design to the publications page", async () => {
    mocks.design = "classic";
    show({ channels: [channel("a")] });
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/telegram-posts"));
    expect(mocks.get).not.toHaveBeenCalled();
  });
});
