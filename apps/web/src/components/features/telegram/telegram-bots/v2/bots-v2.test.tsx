import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { telegramBotsApi, type TelegramBot } from "@/lib/api";
import { botBillingApi } from "@/lib/features/finance/bot-billing-api";
import { configuredBotsApi } from "@/lib/features/telegram/configured-bots-api";
import { I18nProvider } from "@/providers/i18n-provider";
import { TelegramBotsPage } from "../telegram-bots-page";

const { mode, pushToast } = vi.hoisted(() => ({ mode: { v2: true }, pushToast: vi.fn() }));
vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => mode.v2 }));
vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => "/telegram-bots" }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast }) }));
vi.mock("../telegram-support-inbox", () => ({
  useTelegramSupport: () => ({ data: [
    { product: "GROSHLY", configured: true, open: 3, needsReply: 1 },
    { product: "NEXELOQ", configured: true, open: 0, needsReply: 0 },
  ] }),
  TelegramSupportInbox: () => <div>inbox</div>,
  BotSupportPanel: () => null,
}));

const TOKEN = "123456:SECRET-MASKED";

function bot(id: string, applicationType: "FINANCE" | "NONE", name: string): TelegramBot {
  return {
    id,
    workspaceId: "w",
    label: name,
    isActive: true,
    applicationType,
    channelAccessSummary: { totalChannels: 2, canPost: 1, canManageInviteLinks: 1, canViewStats: 0 },
    applicationSummary: null,
    applications: [],
    runtimes: [
      {
        id: `${id}-prod`,
        environment: "PRODUCTION",
        isProcessOwner: true,
        firstName: name,
        username: `${id}_bot`,
        botTokenMasked: TOKEN,
        tokenState: "SAVED",
        runtimeStatus: "ACTIVE",
        webhookStatus: "CONFIGURED",
        webhookConnectionStatus: "CONNECTED",
        webApp: { status: "NOT_CONFIGURED", url: null },
        miniApp: { status: "NOT_CONFIGURED", actualUrl: null },
      },
    ],
  };
}

const card = (name: string) => screen.findByRole("article", { name });
const openMenu = async (name: string) => {
  await userEvent.click(within(await card(name)).getByRole("button", { name: `Actions for ${name}` }));
};

function renderPage(ru = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      {ru ? <I18nProvider initialLocale="ru"><TelegramBotsPage /></I18nProvider> : <TelegramBotsPage />}
    </QueryClientProvider>,
  );
}

describe("Telegram bots in v2", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mode.v2 = true;
    pushToast.mockClear();
    vi.spyOn(botBillingApi, "overview").mockResolvedValue({
      analytics: {
        registeredUsers: 40, paidUsers: 10, grantedUsers: 2, freeUsers: 28, activeSubscriptions: 9,
        monthly: 6, yearly: 3, canceled: 1, failedPayments: 4,
        mrr: [{ currency: "XTR", amountMinor: 500 }], collectedRevenue: [],
      },
    } as unknown as Awaited<ReturnType<typeof botBillingApi.overview>>);
    vi.spyOn(telegramBotsApi, "list").mockResolvedValue([
      bot("access", "NONE", "Access bot"),
      bot("fin", "FINANCE", "Groshly"),
    ]);
    vi.spyOn(configuredBotsApi, "overview").mockResolvedValue({
      financeBot: null,
      systemBot: {
        analytics: { registeredUsers: 7, enabledUsers: 7, activeUsers: 5 },
        runtimes: [
          { environment: "PRODUCTION", name: "Nexeloq System", username: "sys_bot", description: null, avatarUrl: null, configured: true, selected: true },
        ],
      },
    });
  });

  it("speaks Russian in the actions of both designs", async () => {
    vi.spyOn(telegramBotsApi, "checkRuntime").mockResolvedValue(bot("access", "NONE", "Access bot"));
    const view = renderPage(true);
    await userEvent.click(screen.getByRole("button", { name: "Подключить бота" }));
    expect(await screen.findByText("Подключить Telegram-бота")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Отмена" }));
    await userEvent.click(within(await card("Access bot")).getByRole("button", { name: "Действия: Access bot" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Проверить связь" }));
    await waitFor(() => expect(pushToast).toHaveBeenCalledWith("Связи и состояние бота обновлены.", "success"));
    view.unmount();
    mode.v2 = false;
    renderPage(true);
    await userEvent.click(await screen.findByRole("button", { name: "Подключить бота" }));
    expect(await screen.findByText("Подключить Telegram-бота")).toBeInTheDocument();
  });

  it.each([["new", true], ["old", false]])("hides the bot token until asked in the %s design", async (_design, v2) => {
    mode.v2 = v2;
    renderPage(true);
    await userEvent.click(await screen.findByRole("button", { name: "Подключить бота" }));
    const token = await screen.findByPlaceholderText("123456:ABC...");
    await userEvent.type(token, "123456:example");
    expect(token).toHaveAttribute("type", "password");
    await userEvent.click(screen.getByRole("button", { name: "Показать пароль" }));
    expect(token).toHaveAttribute("type", "text");
    expect(token).toHaveValue("123456:example");
  });

  it("shows a Russian error when the server rejects a bot connection", async () => {
    vi.spyOn(telegramBotsApi, "create").mockRejectedValue({ response: { data: { message: "This Telegram bot is already connected to this workspace" } } });
    renderPage(true);
    await userEvent.click(screen.getByRole("button", { name: "Подключить бота" }));
    await userEvent.type(await screen.findByPlaceholderText("123456:ABC..."), "123456:example");
    await userEvent.click(screen.getByRole("button", { name: "Подключить" }));
    await waitFor(() => expect(pushToast).toHaveBeenCalledWith("Этот Telegram-бот уже подключён к рабочему пространству.", "error"));
  });

  it("shows every bot as a card with its figures at once, without tokens", async () => {
    renderPage();
    const groshly = await card("Groshly");
    await within(groshly).findByText("25.0%");
    // Bare marks, no tile behind them in either theme.
    expect(groshly.querySelector("img")).toHaveAttribute("src", "/brand/groshly-icon-transparent.png");
    expect((await card("Nexeloq System")).querySelector("img")).toHaveAttribute("src", "/brand/v2/nexeloq-circle.png");
    const figures = within(groshly).getByLabelText("Bot metrics").textContent;
    for (const text of ["Registered40", "Paid10", "Conversion25.0%"]) expect(figures).toContain(text);
    expect(within(await card("Nexeloq System")).getByLabelText("Bot metrics").textContent).toBe("Registered7Active in 30 days5");
    expect(within(await card("Access bot")).getByLabelText("Channel access capabilities").textContent).toContain("Channels2");
    expect(document.body.textContent).not.toContain(TOKEN);
  });

  it("opens the panel of Groshly by its card, for the chosen version", async () => {
    const groshly = bot("fin", "FINANCE", "Groshly");
    groshly.runtimes.push({ ...groshly.runtimes[0]!, id: "fin-local", environment: "LOCAL" });
    vi.spyOn(telegramBotsApi, "list").mockResolvedValue([groshly]);
    renderPage();
    const link = () => screen.getByRole("link", { name: "Groshly" });
    const shown = within(await card("Groshly"));
    expect(link()).toHaveAttribute("href", "/telegram-bots/fin/finance/overview?environment=PRODUCTION");
    await userEvent.click(shown.getByRole("button", { name: "Local" }));
    expect(link()).toHaveAttribute("href", "/telegram-bots/fin/finance/overview?environment=LOCAL");
    expect(botBillingApi.overview).toHaveBeenLastCalledWith("fin", "LOCAL");
  });

  it("switches a card to its support and opens the requests of that bot", async () => {
    renderPage();
    const shown = within(await card("Groshly"));
    await userEvent.click(shown.getByRole("button", { name: "Support · 3" }));
    expect(shown.getByLabelText("Open requests").textContent).toBe("Open requests3Awaiting reply1");
    expect(shown.queryByLabelText("Bot metrics")).toBeNull();
    await userEvent.click(shown.getByRole("button", { name: "Open requests list" }));
    expect(push).toHaveBeenCalledWith("/telegram-bots?tab=support", { scroll: false });
    expect(within(await card("Nexeloq System")).getByRole("button", { name: "Support · 0" })).toBeInTheDocument();
    expect(within(await card("Access bot")).queryByRole("button", { name: /Support/ })).toBeNull();
  });

  it("offers every action of an access bot in its menu", async () => {
    const check = vi.spyOn(telegramBotsApi, "checkRuntime").mockResolvedValue(bot("access", "NONE", "Access bot"));
    renderPage();
    await openMenu("Access bot");
    for (const name of ["Refresh", "Edit token", "Add local version", "Edit bot", "Change app", "Delete bot"])
      expect(screen.getByRole("menuitem", { name })).toBeEnabled();
    await userEvent.click(screen.getByRole("menuitem", { name: "Refresh" }));
    expect(check).toHaveBeenCalledWith("access", "PRODUCTION");
    await userEvent.click(within(await card("Access bot")).getByRole("button", { name: "Local" }));
    expect(screen.getByRole("button", { name: "Connect local test bot" })).toBeInTheDocument();
  });

  it("keeps the system bot actions, and closes them where its token is absent", async () => {
    const view = renderPage();
    await openMenu("Nexeloq System");
    expect(screen.getByRole("menuitem", { name: "Refresh from Telegram" })).toBeEnabled();
    expect(screen.getByRole("menuitem", { name: "Edit bot" })).toBeEnabled();
    view.unmount();
    vi.spyOn(configuredBotsApi, "overview").mockResolvedValue({
      financeBot: null,
      systemBot: {
        analytics: { registeredUsers: 4, enabledUsers: 4, activeUsers: 2 },
        runtimes: [{ environment: "PRODUCTION", name: "Nexeloq System", username: "sys_bot", description: null, avatarUrl: null, configured: false, selected: false }],
      },
    });
    renderPage();
    await openMenu("Nexeloq System");
    expect(screen.getByRole("menuitem", { name: "Refresh from Telegram" })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: "Edit bot" })).toBeDisabled();
    expect(within(await card("Nexeloq System")).getByText("view only")).toBeInTheDocument();
  });

  it.each([
    ["ACTIVE", "CONNECTED", "работает на сервере"],
    ["DISABLED", "UNKNOWN", "на сервере"],
    ["ERROR", "NOT_CONNECTED", "ошибка"],
  ] as const)("never calls a bot of another process stopped: %s", async (runtimeStatus, webhookConnectionStatus, label) => {
    const groshly = bot("fin", "FINANCE", "Groshly");
    Object.assign(groshly.runtimes[0]!, { isProcessOwner: false, runtimeStatus, webhookConnectionStatus });
    vi.spyOn(telegramBotsApi, "list").mockResolvedValue([groshly]);
    renderPage(true);
    const shown = within(await card("Groshly"));
    expect(shown.getByText(label)).toBeInTheDocument();
    expect(shown.queryByText("выключен")).toBeNull();
    expect(shown.getByRole("button", { name: "Поддержка · 3" })).toBeInTheDocument();
  });

  it.each(["ACTIVE", "DISABLED"] as const)("keeps showing a saved error of a bot of another process: %s", async (runtimeStatus) => {
    const groshly = bot("fin", "FINANCE", "Groshly");
    Object.assign(groshly.runtimes[0]!, { isProcessOwner: false, runtimeStatus, lastErrorMessage: "webhook timeout" });
    vi.spyOn(telegramBotsApi, "list").mockResolvedValue([groshly]);
    renderPage(true);
    const shown = within(await card("Groshly"));
    expect(shown.getByText("Последняя ошибка: webhook timeout")).toBeInTheDocument();
    expect(shown.getByText("была ошибка")).toBeInTheDocument();
    expect(shown.queryByText(/на сервере/)).toBeNull();
  });

  it("explains a missing version of an access bot in Russian", async () => {
    vi.spyOn(telegramBotsApi, "list").mockResolvedValue([bot("access", "NONE", "Access bot")]);
    renderPage(true);
    await userEvent.click(within(await card("Access bot")).getByRole("button", { name: "Локальная" }));
    expect(screen.getByRole("button", { name: "Подключить локального бота" })).toBeInTheDocument();
  });

  it("still calls a bot of this process stopped when it is", async () => {
    const access = bot("access", "NONE", "Access bot");
    access.runtimes[0]!.runtimeStatus = "DISABLED";
    vi.spyOn(telegramBotsApi, "list").mockResolvedValue([access]);
    renderPage();
    expect(within(await card("Access bot")).getByText("STOPPED")).toBeInTheDocument();
  });

  it("draws no empty frame under the system bot", async () => {
    vi.spyOn(telegramBotsApi, "list").mockResolvedValue([]);
    const view = renderPage();
    await card("Nexeloq System");
    expect(view.container.querySelector(".border-dashed")).toBeNull();
    expect(screen.queryByText("No connected bots yet.")).toBeNull();
  });

  it("says in one line that there are no bots at all", async () => {
    vi.spyOn(telegramBotsApi, "list").mockResolvedValue([]);
    vi.spyOn(configuredBotsApi, "overview").mockResolvedValue({ financeBot: null, systemBot: null });
    const view = renderPage();
    expect(await screen.findByText("No connected bots yet.")).toBeInTheDocument();
    expect(view.container.querySelector(".border-dashed")).toBeNull();
  });

  it("prefers the freshly read numbers over the ones cached in the list", async () => {
    const groshly = bot("fin", "FINANCE", "Groshly");
    const stale = { registeredUsers: 39, activeUsers: 12, paidUsers: 3, activeSubscriptions: 0, failedPayments: 0 };
    groshly.applicationSummary = { applicationType: "FINANCE", finance: { PRODUCTION: stale } };
    vi.spyOn(telegramBotsApi, "list").mockResolvedValue([groshly]);
    renderPage();
    await screen.findByText("25.0%");
    expect(within(await card("Groshly")).getByLabelText("Bot metrics").textContent).toBe("Registered40Active in 30 days12Paid10Conversion25.0%");
  });

  it("says that billing did not load and never passes numbers of both versions for one", async () => {
    const groshly = bot("fin", "FINANCE", "Groshly");
    groshly.runtimes.push({ ...groshly.runtimes[0]!, id: "fin-local", environment: "LOCAL" });
    const both = { registeredUsers: 39, activeUsers: 12, paidUsers: 3, activeSubscriptions: 0, failedPayments: 0 };
    groshly.applicationSummary = { applicationType: "FINANCE", finance: { PRODUCTION: both, LOCAL: both } };
    vi.spyOn(telegramBotsApi, "list").mockResolvedValue([groshly]);
    const read = vi.mocked(botBillingApi.overview);
    const loaded = await read("fin", "PRODUCTION");
    read.mockReset().mockRejectedValueOnce(new Error("boom")).mockResolvedValue(loaded);
    renderPage();
    const shown = within(await card("Groshly"));
    expect(await shown.findByRole("alert")).toHaveTextContent("Could not load billing figures.");
    expect(shown.getByLabelText("Bot metrics").textContent).toBe("Registered—Active in 30 days, both versions12Paid—Conversion—");
    await userEvent.click(shown.getByRole("button", { name: "Retry" }));
    expect(await shown.findByText("25.0%")).toBeInTheDocument();
    expect(shown.queryByRole("alert")).toBeNull();
  });

  it("reads billing only when the card comes into view", async () => {
    let show: (entries: Array<{ isIntersecting: boolean }>) => void = () => undefined;
    vi.stubGlobal("IntersectionObserver", class {
      constructor(callback: typeof show) { show = callback; }
      observe() {}
      disconnect() {}
    });
    try {
      renderPage();
      const shown = within(await card("Groshly"));
      expect(botBillingApi.overview).not.toHaveBeenCalled();
      act(() => show([{ isIntersecting: true }]));
      expect(await shown.findByText("25.0%")).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reports a failed system bot load and retries", async () => {
    const overview = vi.spyOn(configuredBotsApi, "overview").mockRejectedValue(new Error("boom"));
    renderPage();
    expect(await screen.findByText("Could not load system bot analytics.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(overview).toHaveBeenCalledTimes(2);
  });
});
