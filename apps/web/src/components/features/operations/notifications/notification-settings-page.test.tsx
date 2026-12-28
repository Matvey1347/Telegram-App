import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/providers/i18n-provider";
import { authApi, telegramSystemBotApi } from "@/lib/api";
import { publicationNotificationsApi } from "@/lib/features/operations/publication-notifications-api";
import { NotificationSettingsPage } from "./notification-settings-page";
import "@/components/ui/v2/dialog-test";

vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
const design = vi.hoisted(() => ({ v2: false }));
vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => design.v2 }));
vi.mock("@/lib/features/operations/publication-notifications-api", () => ({
  publicationNotificationsApi: { settings: vi.fn(), preview: vi.fn(), save: vi.fn() },
}));
vi.mock("@/lib/api", () => ({
  authApi: { me: vi.fn() },
  telegramSystemBotApi: {
    notificationGroup: vi.fn(),
    createNotificationGroupLink: vi.fn(),
    disconnectNotificationGroup: vi.fn(),
    notificationAccount: vi.fn(),
    createNotificationAccountLink: vi.fn(),
    disconnectNotificationAccount: vi.fn(),
  },
}));

function renderPage(english = false) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider initialLocale={english ? "en" : "ru"}><NotificationSettingsPage /></I18nProvider>
    </QueryClientProvider>,
  );
}

describe("NotificationSettingsPage", () => {
  beforeEach(() => {
    design.v2 = false;
    vi.mocked(authApi.me).mockResolvedValue({
      workspace: {
        id: "workspace-1",
        name: "Business",
        role: "owner",
      },
    } as Awaited<ReturnType<typeof authApi.me>>);
  });

  it("shows the selected personal account separately from the notification group", async () => {
    vi.mocked(telegramSystemBotApi.notificationGroup).mockResolvedValue({
      connected: true,
      chatTitle: "Operations alerts",
      botUsername: "nexeloq_bot",
      photoUrl: "data:image/png;base64,dGVzdA==",
    });
    vi.mocked(telegramSystemBotApi.notificationAccount).mockResolvedValue({
      connected: true,
      telegramUsername: "primary_admin",
      displayName: "@primary_admin",
      telegramUserId: "12345",
      botUsername: "nexeloq_bot",
      photoUrl: "data:image/png;base64,dGVzdA==",
    });

    renderPage();

    expect(
      await screen.findByRole("link", { name: "@nexeloq_bot" }),
    ).toHaveAttribute("href", "https://t.me/nexeloq_bot");
    expect(screen.getByText("@primary_admin")).toBeInTheDocument();
    expect(screen.getByText("Operations alerts")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "@primary_admin" })).toHaveAttribute("src", "data:image/png;base64,dGVzdA==");
    expect(screen.getByRole("img", { name: "Operations alerts" })).toHaveAttribute("src", "data:image/png;base64,dGVzdA==");
    expect(
      screen.getByText(/Сообщения от бота будут приходить на этот аккаунт/),
    ).toBeInTheDocument();
  });

  it("generates a private account link from its own action menu", async () => {
    vi.mocked(telegramSystemBotApi.notificationGroup).mockResolvedValue({
      connected: false,
      chatTitle: null,
      botUsername: "nexeloq_bot",
    });
    vi.mocked(telegramSystemBotApi.notificationAccount).mockResolvedValue({
      connected: false,
      telegramUsername: null,
      displayName: null,
      telegramUserId: null,
      botUsername: "nexeloq_bot",
    });
    vi.mocked(
      telegramSystemBotApi.createNotificationAccountLink,
    ).mockResolvedValue({
      token: "one-time-token",
      botUsername: "nexeloq_bot",
      expiresAt: "2026-11-12T12:00:00.000Z",
    });
    renderPage();

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Действия с аккаунтом уведомлений",
      }),
    );
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Подключить аккаунт" }),
    );

    expect(
      await screen.findByRole("link", { name: /Открыть dev бот/ }),
    ).toHaveAttribute(
      "href",
      "https://t.me/nexeloq_bot?start=workspace_notify_one-time-token",
    );
    expect(
      telegramSystemBotApi.createNotificationGroupLink,
    ).not.toHaveBeenCalled();
  });

  it("shows independent retry errors for the account and group", async () => {
    vi.mocked(telegramSystemBotApi.notificationGroup).mockRejectedValue(
      new Error("unavailable"),
    );
    vi.mocked(telegramSystemBotApi.notificationAccount).mockRejectedValue(
      new Error("unavailable"),
    );

    renderPage();

    expect(
      await screen.findByText(/Не удалось загрузить аккаунт уведомлений/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Не удалось загрузить группу/)).toBeInTheDocument();
  });

  it("addresses the group command to the selected bot", async () => {
    vi.mocked(telegramSystemBotApi.notificationGroup).mockResolvedValue({ connected: false, chatTitle: null, botUsername: "prod_bot" });
    vi.mocked(telegramSystemBotApi.notificationAccount).mockResolvedValue({ connected: false, telegramUsername: null, displayName: null, botUsername: "prod_bot" });
    vi.mocked(telegramSystemBotApi.createNotificationGroupLink).mockResolvedValue({ token: "abcdefghijklmnopqrstuv", botUsername: "prod_bot", expiresAt: new Date(Date.now() + 60_000).toISOString() });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Действия с группой уведомлений" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Подключить группу" }));
    expect(await screen.findByText("/connect_workspace@prod_bot abcdefghijklmnopqrstuv")).toBeInTheDocument();
  });

  it("disconnects the account only after confirmation", async () => {
    vi.mocked(telegramSystemBotApi.notificationGroup).mockResolvedValue({
      connected: false, chatTitle: null, botUsername: "nexeloq_bot",
    });
    vi.mocked(telegramSystemBotApi.notificationAccount).mockResolvedValue({
      connected: true, telegramUsername: "primary_admin", displayName: "@primary_admin",
      telegramUserId: "12345", botUsername: "nexeloq_bot",
    });
    vi.mocked(telegramSystemBotApi.disconnectNotificationAccount).mockResolvedValue(undefined as never);
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Действия с аккаунтом уведомлений" }));
    await waitFor(() => expect(telegramSystemBotApi.notificationAccount).toHaveBeenCalled());
    await screen.findByText("@primary_admin");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Отключить аккаунт" }));
    expect(telegramSystemBotApi.disconnectNotificationAccount).not.toHaveBeenCalled();

    fireEvent.click(await screen.findByRole("button", { name: "Отключить аккаунт" }));
    await waitFor(() =>
      expect(telegramSystemBotApi.disconnectNotificationAccount).toHaveBeenCalledTimes(1),
    );
  });

  it("disconnects the group only after confirmation", async () => {
    vi.mocked(telegramSystemBotApi.notificationGroup).mockResolvedValue({
      connected: true, chatTitle: "Operations alerts", botUsername: "nexeloq_bot",
    });
    vi.mocked(telegramSystemBotApi.notificationAccount).mockResolvedValue({
      connected: false, telegramUsername: null, displayName: null, telegramUserId: null, botUsername: "nexeloq_bot",
    });
    vi.mocked(telegramSystemBotApi.disconnectNotificationGroup).mockResolvedValue(undefined as never);
    renderPage();

    await screen.findByText("Operations alerts");
    fireEvent.click(await screen.findByRole("button", { name: /Действия с группой/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Отключить группу" }));
    expect(telegramSystemBotApi.disconnectNotificationGroup).not.toHaveBeenCalled();

    fireEvent.click(await screen.findByRole("button", { name: "Отключить группу" }));
    await waitFor(() =>
      expect(telegramSystemBotApi.disconnectNotificationGroup).toHaveBeenCalledTimes(1),
    );
  });

  it("speaks English in the classic design too", async () => {
    vi.mocked(telegramSystemBotApi.notificationGroup).mockResolvedValue({ connected: false, chatTitle: null, botUsername: "prod_bot" });
    vi.mocked(telegramSystemBotApi.notificationAccount).mockResolvedValue({ connected: false, telegramUsername: null, displayName: null, botUsername: "prod_bot" });
    const { container } = renderPage(true);
    expect(await screen.findByText("No group connected")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Notifications" })).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/[А-Яа-яЁё]/);
  });

  it("previews the selected event in English without loading previews up front", async () => {
    design.v2 = true;
    vi.mocked(publicationNotificationsApi.settings).mockResolvedValue({
      enabled: false, excludedChannelIds: [], channels: [],
      scheduledConfirmationDestination: "TELEGRAM_PRIVATE", publishedConfirmationDestination: "TELEGRAM_GROUP",
      publicationCheckDestination: "DISABLED", coverageDestination: "IN_APP",
      autopilotDestination: "TELEGRAM_GROUP", autopilotErrorDestination: "IN_APP",
    });
    vi.mocked(publicationNotificationsApi.preview).mockResolvedValue({
      scheduledConfirmation: [{ text: "Scheduled example" }], publishedConfirmation: [{ text: "Published example" }],
      publicationCheck: [], coverage: [], autopilot: [], autopilotError: [],
    });
    renderPage(true);
    const preview = await screen.findByRole("button", { name: "Preview: Post published" });
    expect(publicationNotificationsApi.preview).not.toHaveBeenCalled();
    fireEvent.click(preview);
    expect(await screen.findByText("Published example")).toBeInTheDocument();
    expect(screen.queryByText("Scheduled example")).toBeNull();
  });

  it("shows all six destinations immediately, retaining changes while managing Telegram", async () => {
    design.v2 = true;
    const channels = [{ id: "1", title: "News", iconPresentation: null }, { id: "2", title: "Tech", iconPresentation: null }];
    vi.mocked(telegramSystemBotApi.notificationGroup).mockResolvedValue({ connected: true, chatTitle: "Operations alerts", botUsername: "nexeloq_bot" });
    vi.mocked(publicationNotificationsApi.settings).mockResolvedValue({
      enabled: true, excludedChannelIds: ["2"], channels,
      scheduledConfirmationDestination: "TELEGRAM_PRIVATE", publishedConfirmationDestination: "TELEGRAM_PRIVATE",
      publicationCheckDestination: "TELEGRAM_GROUP", coverageDestination: "IN_APP",
      autopilotDestination: "TELEGRAM_GROUP", autopilotErrorDestination: "IN_APP",
    });
    vi.mocked(publicationNotificationsApi.save).mockImplementation(async (value) => ({ ...value, channels }));
    renderPage();

    const scheduled = await screen.findByRole("button", { name: "Публикация запланирована" });
    expect(screen.getAllByRole("button", { name: /^Предпросмотр: / })).toHaveLength(6);
    expect(screen.queryByRole("button", { name: "Групповые уведомления" })).toBeNull();
    fireEvent.click(scheduled);
    fireEvent.click(await screen.findByRole("option", { name: /В группу/ }));
    expect(scheduled).toHaveTextContent("Operations alerts");
    fireEvent.click(screen.getByRole("button", { name: "Подключения Telegram" }));
    expect(screen.getByRole("button", { name: "Действия с группой уведомлений" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Отмена" }));

    const exclusions = screen.getByRole("button", { name: "Исключить каналы" });
    expect(exclusions).toHaveTextContent("Tech");
    fireEvent.click(exclusions);
    fireEvent.click(screen.getByRole("button", { name: "Tech" }));
    fireEvent.change(screen.getByPlaceholderText("Поиск каналов"), { target: { value: "news" } });
    expect(screen.queryByRole("button", { name: "Tech" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "News" }));
    fireEvent.click(exclusions);
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(publicationNotificationsApi.save).toHaveBeenCalledWith(
      expect.objectContaining({ scheduledConfirmationDestination: "TELEGRAM_GROUP",
        publishedConfirmationDestination: "TELEGRAM_PRIVATE", excludedChannelIds: ["1"] }),
      expect.anything(),
    ));
  });
});
