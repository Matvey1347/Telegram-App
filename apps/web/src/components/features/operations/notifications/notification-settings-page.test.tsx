import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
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

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <NotificationSettingsPage />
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

  it("lists the settings as rows in the v2 design and opens a row in its window", async () => {
    design.v2 = true;
    vi.mocked(telegramSystemBotApi.notificationGroup).mockResolvedValue({ connected: true, chatTitle: "Operations alerts", botUsername: "nexeloq_bot" });
    renderPage();
    const row = await screen.findByRole("button", { name: "Групповые уведомления" });
    await waitFor(() => expect(row).toHaveTextContent("Operations alerts"));
    expect(screen.queryByRole("button", { name: "Действия с группой уведомлений" })).toBeNull();
    fireEvent.click(row);
    expect(screen.getByRole("button", { name: "Действия с группой уведомлений" })).toBeInTheDocument();
  });

  it("keeps unsaved publication settings while their window is closed", async () => {
    design.v2 = true;
    vi.mocked(publicationNotificationsApi.settings).mockResolvedValue({ enabled: true, excludedChannelIds: [], channels: [] } as never);
    renderPage();
    const open = async () => fireEvent.click(await screen.findByRole("button", { name: "Уведомления о публикациях" }));
    await open();
    fireEvent.click((await screen.findAllByRole("button", { pressed: true }))[0]);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await open();
    expect(screen.getByRole("button", { name: "Сохранить" })).toBeInTheDocument();
  });
});
