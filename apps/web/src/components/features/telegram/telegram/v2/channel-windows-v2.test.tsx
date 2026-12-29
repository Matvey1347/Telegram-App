import "@/components/ui/v2/dialog-test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { telegramAdSalesApi, telegramChannelsApi, telegramPublicationSchedulesApi } from "@/lib/api";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { I18nProvider } from "@/providers/i18n-provider";
import { ToastProvider } from "@/providers/toast-provider";
import { telegramChannelKeys } from "@/lib/query-keys";
import { adAnalysisPermissions } from "../telegram-channels-permissions";
import { testChannel } from "./channel-fixture";
import { ChannelListV2 } from "./channel-list-v2";
import { type ChannelView, ChannelWindowsV2 } from "./channel-windows-v2";

const links = vi.hoisted(() => ({ saved: [] as object[] }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w", timezone: "Europe/Kyiv", access: { isOwner: true, permissionKeys: [] } } }) }));
vi.mock("@/lib/features/telegram/use-telegram-invite-link-options", () => ({ useTelegramInviteLinkOptions: () => ({ links: links.saved, loading: false, initialLink: null, requestAll: () => undefined }) }));
vi.mock("recharts", () => {
  const Box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  const None = () => null;
  return { ResponsiveContainer: Box, AreaChart: Box, LineChart: Box, Area: None, Line: None, CartesianGrid: None, Legend: None, Tooltip: None, XAxis: None, YAxis: None };
});

const point = (date: string, subscribers: number) => ({ date, subscribers, averageViews: 90, averageReactions: 3, postsPublished: 1, invested: 1000, revenue: 500, paybackPercent: 50, adsLeft: 4 });
const actions = { canEdit: true, analysisCan: adAnalysisPermissions({ isOwner: true, permissionKeys: [] }), onSync: vi.fn(), onEditAnalysis: vi.fn(), onDeleteAnalysis: vi.fn() };
const onClose = vi.fn();
const text = (element: HTMLElement) => element.textContent!.replace(/\s/g, " ");
const LATIN_WORD = /[A-Za-z]{3,}/g;
/** Names, addresses and terms that are the same in both languages. */
const SAME = /Channel 1|Nexeloq|Telegram|TgStat|MTProto|Post Messages|https?:\S*|CPM|CPA|KPI|UAH|USD|EUR|[Ee]moji|Bot\b/g;

let client: QueryClient;
const page = (children: ReactNode) => (
  <AppearanceProvider initialAppearance={{ design: "v2", theme: "light" }}><I18nProvider initialLocale="ru"><QueryClientProvider client={client}>
    <ToastProvider>{children}</ToastProvider>
  </QueryClientProvider></I18nProvider></AppearanceProvider>
);
async function show(view: ChannelView, channel = testChannel("1")) {
  render(page(<ChannelWindowsV2 channel={channel} view={view} onClose={onClose} {...actions} />));
  return screen.findByRole("dialog");
}

// The windows are loaded on demand; a busy machine must not turn that into a timeout.
beforeAll(async () => {
  await Promise.all([import("../telegram-dynamics-modal"), import("../channel-traffic-attribution-modal"), import("../channel-settings-modal")]);
}, 60_000);

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  links.saved = [];
  window.localStorage.clear();
  vi.spyOn(telegramChannelsApi, "performanceHistory").mockResolvedValue({ range: "7d", periodDays: 7, currency: "UAH", points: [point("2026-02-01T00:00:00.000Z", 1250), point("2026-02-07T00:00:00.000Z", 1200)] } as never);
  vi.spyOn(telegramChannelsApi, "periodComparison").mockResolvedValue({} as never);
  vi.spyOn(telegramChannelsApi, "trafficAttribution").mockResolvedValue({
    channelId: "1", acquired: 30, retained: 20, unsubscribed: 10, currency: "UAH", retainedSubscriberCost: 9, points: [], historyTruncated: false, dataQualityNote: "Counters are collected during channel sync.",
    sources: [{ kind: "AD_CAMPAIGNS", label: "Ad campaigns", acquired: 30, unsubscribed: 10, sourceCount: 1, linkCount: 2, currency: "UAH", retainedSubscriberCost: 9 }], items: [],
  } as never);
  vi.spyOn(telegramChannelsApi, "analyticsSources").mockRejectedValue(new Error("not here"));
  vi.spyOn(telegramPublicationSchedulesApi, "getAssignment").mockResolvedValue(null as never);
  vi.spyOn(telegramPublicationSchedulesApi, "list").mockResolvedValue([]);
  vi.spyOn(telegramAdSalesApi, "getChannelSetup").mockResolvedValue({ products: [{ id: "p", name: "No auto-delete", isPermanent: true, isActive: true, topDurationMinutes: 60 }] } as never);
});

describe("ChannelWindowsV2", () => {
  it("starts the statistics with the change of the period and the waiting requests, then the classic charts", async () => {
    const sheet = await show("stats");
    expect(await within(sheet).findByText("Ждут вступления")).toBeInTheDocument();
    await within(sheet).findByText("Записи за период");
    const shown = text(sheet);
    expect(shown).toMatch(/Подписчики за период-50 \(-4,0%\)Ждут вступления7/);
    expect(shown.indexOf("Ждут вступления")).toBeLessThan(shown.indexOf("Записи за период"));
    expect(within(sheet).getByRole("group", { name: "Период истории канала" }).textContent).toBe("Сегодня7 дней30 дней90 днейВсё время");
    expect(shown).toMatch(/Осталось реклам/);
    expect(shown.replace(SAME, "").match(LATIN_WORD)).toBeNull();
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
  });

  it("does not invent a change without history or requests without data", async () => {
    vi.spyOn(telegramChannelsApi, "performanceHistory").mockResolvedValue({ points: [] } as never);
    const sheet = await show("stats", testChannel("1", {}, { bookingSchedule: null }));
    await within(sheet).findByText(/Истории канала за этот период пока нет/);
    expect(text(sheet)).toContain("Подписчики за периоднет данныхЖдут вступлениянет данных");
  });

  it("keeps the ad analysis of an external channel on top of the statistics", async () => {
    const sheet = await show("stats", testChannel("1", { adminLinks: [] }));
    await userEvent.click(await within(sheet).findByRole("button", { name: "Оценить" }));
    expect(actions.onEditAnalysis).toHaveBeenCalled();
  });

  it("shows a view-only member the statistics of an external channel without the analysis button", async () => {
    render(page(<ChannelWindowsV2 channel={testChannel("1", { adminLinks: [] })} view="stats" onClose={onClose} {...actions} analysisCan={adAnalysisPermissions({ isOwner: false, permissionKeys: ["advertising.view"] })} />));
    const sheet = await screen.findByRole("dialog");
    expect(await within(sheet).findByText("Ждут вступления")).toBeInTheDocument();
    expect(within(sheet).queryByRole("button", { name: "Оценить" })).toBeNull();
  });

  it("shows the classic traffic sources in Russian", async () => {
    const sheet = await show("sources");
    await within(sheet).findByText("Привлечено");
    const shown = text(sheet);
    expect(shown).toContain("Рекламные кампании · 30");
    expect(shown).toContain("Источников: 1 · ссылок: 2");
    expect(shown.replace(SAME, "").match(LATIN_WORD)).toBeNull();
  });

  it("opens the classic settings with their five tabs and the setup progress in Russian", async () => {
    const sheet = await show("settings");
    expect(screen.getByRole("dialog", { name: "Настройки канала" })).toBe(sheet);
    const tabs = within(sheet).getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Оформление", "Экономика", "Расписание", "Бот", "Источники"]);
    expect(text(sheet)).toMatch(/Настроено\d+%/);
    for (const tab of tabs.slice(0, 4)) {
      await userEvent.click(tab);
      await new Promise((done) => setTimeout(done));
      expect({ tab: tab.textContent, english: text(sheet).replace(SAME, "").match(LATIN_WORD) }).toEqual({ tab: tab.textContent, english: null });
    }
    // Nothing was changed, so there is nothing to ask about.
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("asks before the settings close with unsaved changes", async () => {
    const sheet = await show("settings");
    await userEvent.click(within(sheet).getByRole("tab", { name: "Экономика" }));
    const cpm = within(sheet).getAllByRole<HTMLInputElement>("textbox")[0];
    await userEvent.clear(cpm);
    await userEvent.type(cpm, "321");
    const outside = () => fireEvent.mouseDown(sheet.parentElement!);
    for (const close of [() => userEvent.keyboard("{Escape}"), outside, () => userEvent.click(within(sheet).getByRole("button", { name: "Закрыть диалог" }))]) {
      await close();
      expect(question()).toBeInTheDocument();
      await userEvent.click(within(question()!).getByRole("button", { name: "Вернуться" }));
      expect(question()).toBeNull();
    }
    outside();
    await userEvent.keyboard("{Escape}");
    expect(question()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(cpm).toHaveValue("321");
    outside();
    await userEvent.click(within(question()!).getByRole("button", { name: "Закрыть без сохранения" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  const question = () => screen.queryByRole("dialog", { name: "Закрыть без сохранения?" });
  /** Escape asks first, and the answer keeps the window; or it closes the window at once. */
  async function expectQuestion(asked: boolean) {
    onClose.mockClear();
    await userEvent.keyboard("{Escape}");
    if (!asked) {
      expect(question()).toBeNull();
      return expect(onClose).toHaveBeenCalledOnce();
    }
    await userEvent.click(within(question()!).getByRole("button", { name: "Вернуться" }));
    expect(onClose).not.toHaveBeenCalled();
  }

  it("asks about a changed publication plan until it is as it was", async () => {
    const slots = [{ id: "s1", title: "Утро", kind: "AD", time: "09:00" }, { id: "s2", title: "Вечер", kind: "AD", time: "19:00" }];
    const schedule = { id: "plan", name: "План", slots };
    vi.spyOn(telegramPublicationSchedulesApi, "list").mockResolvedValue([schedule] as never);
    vi.spyOn(telegramPublicationSchedulesApi, "getAssignment").mockResolvedValue({ scheduleId: "plan", schedule, selectionMode: "FULL", selectedSlotIds: [], updatedAt: "1" } as never);
    const sheet = await show("settings");
    await userEvent.click(within(sheet).getByRole("tab", { name: "Расписание" }));
    const morning = await within(sheet).findByRole("checkbox", { name: /Утро/ });
    await userEvent.click(morning);
    await expectQuestion(true);
    // The slot is now the last one ticked, and still the plan is the saved one.
    await userEvent.click(morning);
    await expectQuestion(false);
  });

  it("still knows the saved publishers when the loaded ones are long forgotten", async () => {
    const bot = { sourceId: "first", sourceType: "BOT", displayName: "first", publishingOrder: 1, permissions: { canPostMessages: true } };
    vi.spyOn(telegramChannelsApi, "analyticsSources").mockResolvedValue({ sources: [bot] } as never);
    const sheet = await show("settings");
    const open = (tab: string) => userEvent.click(within(sheet).getByRole("tab", { name: tab }));
    const forget = async () => {
      await open("Экономика");
      client.removeQueries({ queryKey: telegramChannelKeys.analyticsSources("1") });
      await open("Оформление");
    };
    await open("Источники");
    await userEvent.click(await within(sheet).findByRole("button", { name: "Убрать first" }));
    await forget();
    await expectQuestion(true);
    await open("Источники");
    await userEvent.click(await within(sheet).findByRole("button", { name: "Назначить first" }));
    await forget();
    await expectQuestion(false);
  });

  it("takes the publishers as saved once they are, even if the rest of the save failed", async () => {
    const bot = { sourceId: "first", sourceType: "BOT", displayName: "first", publishingOrder: 1, permissions: { canPostMessages: true } };
    vi.spyOn(telegramChannelsApi, "analyticsSources").mockResolvedValue({ sources: [bot] } as never);
    vi.spyOn(telegramChannelsApi, "updateQuiet").mockRejectedValue(new Error("offline"));
    const publishers = vi.spyOn(telegramChannelsApi, "setPublishers").mockResolvedValue([] as never);
    const sheet = await show("settings");
    await userEvent.click(within(sheet).getByRole("tab", { name: "Источники" }));
    await userEvent.click(await within(sheet).findByRole("button", { name: "Убрать first" }));
    const save = within(sheet).getByRole("button", { name: "Сохранить" });
    await userEvent.click(save);
    await waitFor(() => expect(publishers).toHaveBeenCalledWith("1", []));
    await waitFor(() => expect(save).toBeEnabled());
    // Back in the list is now the change: the server has no publishers.
    await userEvent.click(await within(sheet).findByRole("button", { name: "Назначить first" }));
    await expectQuestion(true);
  });

  it("closes the settings, unsaved, when the right to edit is taken away, and does not bring them back with it", async () => {
    const save = vi.spyOn(telegramChannelsApi, "updateQuiet").mockResolvedValue({} as never);
    const list = (canEdit: boolean) => page(<ChannelListV2 channels={[testChannel("1")]} loading={false} failed={false} sort="subscribers" {...actions} canEdit={canEdit} />);
    const { rerender } = render(list(true));
    await userEvent.click(screen.getByRole("button", { name: /Открыть настройки/ }));
    const sheet = await screen.findByRole("dialog", { name: "Настройки канала" });
    await userEvent.click(within(sheet).getByRole("tab", { name: "Экономика" }));
    await userEvent.type(within(sheet).getAllByRole("textbox")[0], "1");
    await userEvent.keyboard("{Escape}");
    expect(question()).toBeInTheDocument();
    for (const canEdit of [false, true]) {
      rerender(list(canEdit));
      expect(screen.queryByRole("dialog")).toBeNull();
    }
    expect(save).not.toHaveBeenCalled();
  });

  it.each(["stats", "sources"] as const)("keeps the window of the %s, which only shows, without the right to edit", async (view) => {
    render(page(<ChannelWindowsV2 channel={testChannel("1")} view={view} onClose={onClose} {...actions} canEdit={false} />));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("asks about changed publishers and synchronization until they are as they were", async () => {
    const bot = (sourceId: string, publishingOrder: number) => ({ sourceId, sourceType: "BOT", displayName: sourceId, publishingOrder, permissions: { canPostMessages: true } });
    vi.spyOn(telegramChannelsApi, "analyticsSources").mockResolvedValue({ sources: [bot("second", 2), bot("first", 1)] } as never);
    const sheet = await show("settings", testChannel("1", { autoSyncEnabled: true, syncIncludePostMetrics: true }));
    await userEvent.click(within(sheet).getByRole("tab", { name: "Источники" }));
    for (const [change, back] of [["Выше second", "Выше first"], ["Метрики постов", "Метрики постов"], ["Автосинхронизация", "Автосинхронизация"]]) {
      await userEvent.click(await within(sheet).findByRole("button", { name: change }));
      await expectQuestion(true);
      await userEvent.click(within(sheet).getByRole("button", { name: back }));
      await expectQuestion(false);
    }
  });

  it("keeps the changes and still asks after a failed save", async () => {
    const save = vi.spyOn(telegramChannelsApi, "updateQuiet").mockRejectedValue(new Error("offline"));
    const sheet = await show("settings");
    await userEvent.click(within(sheet).getByRole("tab", { name: "Экономика" }));
    const cpm = within(sheet).getAllByRole<HTMLInputElement>("textbox")[0];
    await userEvent.clear(cpm);
    await userEvent.type(cpm, "321");
    const button = within(sheet).getByRole("button", { name: "Сохранить" });
    await userEvent.click(button);
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    await waitFor(() => expect(button).toBeEnabled());
    expect(onClose).not.toHaveBeenCalled();
    expect(cpm).toHaveValue("321");
    await expectQuestion(true);
  });

  it("does not take the saved links it loads for a change of the member", async () => {
    links.saved = [{ id: "l", name: "Main", url: "https://t.me/+l", isDefaultForChannel: true }];
    await show("settings", testChannel("1", { defaultInviteLinkId: null }));
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
  });
});
