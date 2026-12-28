import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import type { BotAdLinkView } from "@telegram-system/shared";
import { botAdsApi } from "@/lib/features/telegram/bot-ads-api";
import { I18nProvider } from "@/providers/i18n-provider";
import { BotAdsSection } from "./bot-ads-section";

const look = vi.hoisted(() => ({ v2: true }));
vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => look.v2 }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));

const link = {
  id: "l", title: "Осень", createdAt: "2026-11-24T08:00:00.000Z", url: "https://example.test/l", campaignId: "c",
  promo: { id: "p", title: "Крео" }, channel: { id: "ch", title: "🎬 Канал" },
  post: { id: "x", status: "DRAFT", scheduledAt: null, publishedAt: null, url: null, requestedPublication: null },
  views: null, reactions: null, clicks: 20, starts: 8, active: 3, retained: 2, paid: 1,
} as BotAdLinkView;

beforeEach(() => {
  vi.restoreAllMocks();
  look.v2 = true;
  vi.spyOn(botAdsApi, "promos").mockResolvedValue({ items: [], hasMore: false });
  vi.spyOn(botAdsApi, "links").mockResolvedValue({ items: [link], hasMore: false });
  vi.spyOn(botAdsApi, "channels").mockResolvedValue([]);
  vi.spyOn(botAdsApi, "placementPromos").mockResolvedValue([]);
});

const open = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <I18nProvider initialLocale="ru"><BotAdsSection botId="fin" environment="LOCAL" /></I18nProvider>
    </QueryClientProvider>,
  );
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));

it("speaks Russian in promos, placements and links of the new design", async () => {
  open();
  expect(await screen.findByText("Активных промо пока нет.")).toBeInTheDocument();
  await press("Архив");
  expect(await screen.findByText("В архиве пусто.")).toBeInTheDocument();
  await press("Размещения");
  const placement = (await screen.findByText("Черновик")).closest("header")!.parentElement!;
  expect(within(placement).getByText("Канал")).toBeInTheDocument();
  expect(placement.textContent!.replace(link.url, "")).not.toMatch(/[A-Za-z]{3,}/);
  await press("Ссылки");
  expect(screen.getByRole("button", { name: "Создать ссылку-приглашение" })).toBeInTheDocument();
  expect(botAdsApi.links).toHaveBeenLastCalledWith({ botId: "fin", environment: "LOCAL" }, 0, { kind: "link", promoId: undefined, campaignId: undefined });
});

it("opens Russian forms for a campaign, a link and a publication", async () => {
  open();
  await press("Размещения");
  await screen.findByText("Черновик");
  await press("Опубликовать");
  expect(screen.getByRole("dialog", { name: "Публикация размещения" })).toHaveTextContent("Осень · Канал");
  await press("Отмена");
  await press("Создать кампанию");
  const form = screen.getByRole("dialog", { name: "Новая кампания размещений" });
  for (const text of ["Название кампании", "Промо", "Каналы для публикации", "Дата", "Сохранить черновик"])
    expect(form).toHaveTextContent(text);
});

it("speaks Russian in the classic section too", async () => {
  look.v2 = false;
  open();
  expect(await screen.findByText("Активных промо пока нет.")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("tab", { name: "Размещения" }));
  expect(await screen.findByText("Черновик")).toBeInTheDocument();
  expect(screen.getByText("🎬 Канал")).toBeInTheDocument();
});
