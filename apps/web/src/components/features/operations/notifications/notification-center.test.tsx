import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { OperationsNotificationItem } from "@telegram-system/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { operationsNotificationsApi } from "@/lib/features/operations/operations-notifications-api";
import navigation from "@/i18n/locales/en/navigation";
import navigationRu from "@/i18n/locales/ru/navigation";
import { DEFAULT_APPEARANCE } from "@/lib/appearance";
import { NewDesignNavigation } from "@/components/navigation/new-design-context";
import { NotificationCenter } from "./notification-center";

const design = vi.hoisted(() => ({ value: "classic", locale: "en" }));
vi.mock("@/providers/appearance-provider", () => ({
  useAppearance: () => ({ appearance: { ...DEFAULT_APPEARANCE, design: design.value } }),
}));

vi.mock("@/providers/i18n-provider", () => {
  const i18n = { t: (key: keyof typeof navigation) => (design.locale === "ru" ? navigationRu : navigation)[key] ?? key };
  return { useI18n: () => i18n, useOptionalI18n: () => ({ ...i18n, locale: design.locale }) };
});
vi.mock("./use-notification-realtime", () => ({
  useNotificationRealtime: vi.fn(),
}));

function item(
  id: string,
  priority: OperationsNotificationItem["priority"],
  readAt: string | null = null,
): OperationsNotificationItem {
  return {
    id,
    workspaceId: "workspace-1",
    recipientMemberId: "member-1",
    type:
      priority === "HIGH" ? "CRM_PLACEMENT_FAILURE" : "CRM_MESSAGE_RECEIVED",
    priority,
    copyKey:
      priority === "HIGH"
        ? "crm.notification.placementFailure"
        : "crm.notification.messageReceived",
    title: `${priority} notification`,
    body: "Open the CRM activity.",
    metadata: {},
    targetUrl: `/ad-sales/inbox?conversationId=${id}`,
    readAt,
    createdAt: "2026-09-01T10:00:00.000Z",
    expiresAt: "2026-10-01T10:00:00.000Z",
  };
}

function renderCenter(compact = false) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  render(
    <QueryClientProvider client={client}>
      <NewDesignNavigation active={design.value === "v2"}>
        <NotificationCenter workspaceId="workspace-1" enabled compact={compact} />
      </NewDesignNavigation>
    </QueryClientProvider>,
  );
  return client;
}

// jsdom has no modal dialogs.
Object.assign(HTMLDialogElement.prototype, {
  showModal(this: HTMLDialogElement) { this.setAttribute("open", ""); },
  close(this: HTMLDialogElement) { this.removeAttribute("open"); },
});

describe("NotificationCenter", () => {
  afterEach(() => { design.value = "classic"; });
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(operationsNotificationsApi, "unreadCount").mockResolvedValue({
      unread: 101,
    });
    vi.spyOn(operationsNotificationsApi, "markRead").mockResolvedValue({
      unread: 100,
    });
    vi.spyOn(operationsNotificationsApi, "markVisibleRead").mockResolvedValue({
      unread: 100,
    });
    vi.spyOn(operationsNotificationsApi, "markAllRead").mockResolvedValue({
      unread: 0,
    });
  });

  it("uses the compact trigger size inside the sidebar action row", async () => {
    renderCenter(true);

    expect(
      await screen.findByRole("button", { name: "Notifications, 101 unread" }),
    ).toHaveClass("h-8", "w-8");
  });

  it("opens the big sheet on phones and the side panel on desktop in the new design", async () => {
    vi.spyOn(operationsNotificationsApi, "list").mockResolvedValue({ items: [item("high", "HIGH")], nextCursor: null });
    const width = window.innerWidth;
    design.value = "v2";
    try {
      window.innerWidth = 390;
      renderCenter(true);
      const bell = await screen.findByRole("button", { name: "Notifications, 101 unread" });
      await userEvent.click(bell);
      expect(await screen.findByRole("link", { name: "Unread HIGH notification" })).toBeInTheDocument();
      expect(document.querySelector("dialog .nx-sheet[data-tall]")).not.toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "Mark all read" }));
      expect(operationsNotificationsApi.markAllRead).toHaveBeenCalled();
      await userEvent.click(screen.getByRole("button", { name: "Close" }));
      expect(document.querySelector("dialog")).toBeNull();

      window.innerWidth = 1440;
      await userEvent.click(bell);
      expect(await screen.findByRole("button", { name: "Mark visible read" })).toBeInTheDocument();
      expect(document.querySelector("dialog")).toBeNull();
      expect(screen.getByRole("link", { name: "Notification settings" })).toHaveAttribute("href", "/new/settings/notifications");
    } finally {
      design.value = "classic";
      window.innerWidth = width;
    }
  });

  it("shows notifications without exposing obsolete preference controls", async () => {
    const list = vi
      .spyOn(operationsNotificationsApi, "list")
      .mockResolvedValue({ items: [], nextCursor: null });
    renderCenter();

    const trigger = await screen.findByRole("button", {
      name: "Notifications, 101 unread",
    });
    expect(list).not.toHaveBeenCalled();

    await userEvent.click(trigger);
    await screen.findByText(
      "You’re all caught up. New workspace notifications will appear here.",
    );
    expect(list).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: "Notification settings" })).toHaveAttribute("href", "/settings/notifications");

    expect(
      screen.queryByRole("button", { name: "Push" }),
    ).not.toBeInTheDocument();
  });

  it("caps the accessible badge, labels priority/read state, and bounds pagination", async () => {
    let paginationFails = true;
    const list = vi
      .spyOn(operationsNotificationsApi, "list")
      .mockImplementation(async ({ cursor }) => {
        if (!cursor) {
          return {
            items: [item("high", "HIGH"), item("low", "LOW", "read")],
            nextCursor: "next",
          };
        }
        if (paginationFails) {
          paginationFails = false;
          throw new Error("page failed");
        }
        return { items: [item("normal", "NORMAL")], nextCursor: null };
      });
    renderCenter();

    const trigger = await screen.findByRole("button", {
      name: "Notifications, 101 unread",
    });
    expect(trigger).toHaveTextContent("99+");
    await userEvent.click(trigger);
    expect(await screen.findByText("High priority")).toBeInTheDocument();
    expect(screen.queryByText("Low priority")).not.toBeInTheDocument();
    expect(screen.getByText("Unread")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Unread HIGH notification" }),
    ).toHaveAttribute("href", "/ad-sales/inbox?conversationId=high");

    await userEvent.click(
      screen.getByRole("button", { name: "Mark visible read" }),
    );
    await waitFor(() => {
      expect(
        vi.mocked(operationsNotificationsApi.markVisibleRead).mock
          .calls[0]?.[0],
      ).toEqual(["high"]);
    });
    expect(screen.queryByText("Unread")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(
      await screen.findByText("More notifications could not be loaded."),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("NORMAL notification")).toBeInTheDocument();
    expect(list).toHaveBeenLastCalledWith(
      { limit: 25, cursor: "next" },
      expect.any(AbortSignal),
    );
  });

  it("renders the exact empty state", async () => {
    vi.spyOn(operationsNotificationsApi, "list").mockResolvedValue({
      items: [],
      nextCursor: null,
    });
    renderCenter();
    await userEvent.click(
      await screen.findByRole("button", { name: "Notifications, 101 unread" }),
    );
    expect(
      await screen.findByText(
        "You’re all caught up. New workspace notifications will appear here.",
      ),
    ).toBeInTheDocument();
  });

  it("reuses a fresh notification page on reopen and reloads after invalidation", async () => {
    const list = vi
      .spyOn(operationsNotificationsApi, "list")
      .mockResolvedValue({ items: [], nextCursor: null });
    const client = renderCenter();
    const trigger = await screen.findByRole("button", {
      name: "Notifications, 101 unread",
    });

    await userEvent.click(trigger);
    await screen.findByText(
      "You’re all caught up. New workspace notifications will appear here.",
    );
    await userEvent.keyboard("{Escape}");
    await userEvent.click(trigger);
    await screen.findByText(
      "You’re all caught up. New workspace notifications will appear here.",
    );
    expect(list).toHaveBeenCalledTimes(1);

    await userEvent.keyboard("{Escape}");
    await client.invalidateQueries({
      queryKey: ["operations-notifications", "workspace-1", "list"],
      exact: true,
    });
    await userEvent.click(trigger);
    await screen.findByText(
      "You’re all caught up. New workspace notifications will appear here.",
    );
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  });

  it.each(["classic", "v2"])("renders and marks a grouped CRM message with its avatar in %s", async (mode) => {
    design.value = mode;
    vi.spyOn(operationsNotificationsApi, "list").mockResolvedValue({
      items: [
        {
          ...item("conversation-1", "NORMAL"),
          presentation: {
            kind: "crm-message",
            conversationId: "conversation-1",
            contactId: "contact-1",
            senderName: "Ada Client",
            avatarUrl: "https://cdn.example/ada.jpg",
            messageCount: 4,
            notificationIds: ["conversation-1", "conversation-1-message-2"],
          },
        },
      ],
      nextCursor: null,
    });
    renderCenter();
    await userEvent.click(
      await screen.findByRole("button", { name: "Notifications, 101 unread" }),
    );

    expect(
      screen.queryByRole("button", { name: "Push" }),
    ).not.toBeInTheDocument();
    expect(await screen.findByText("Ada Client")).toBeInTheDocument();
    expect(screen.getByText("4 messages")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Ada Client" })).toHaveAttribute(
      "src",
      "https://cdn.example/ada.jpg",
    );
    const groupedNotification = screen.getByRole("link", {
      name: mode === "v2" ? "Unread Ada Client" : "Unread NORMAL notification",
    });
    groupedNotification.addEventListener("click", (event) =>
      event.preventDefault(),
    );
    await userEvent.click(groupedNotification);
    await waitFor(() =>
      expect(operationsNotificationsApi.markVisibleRead).toHaveBeenCalledWith(
        ["conversation-1", "conversation-1-message-2"],
        expect.anything(),
      ),
    );
  });

  it("shows an initial error with a retry", async () => {
    const list = vi
      .spyOn(operationsNotificationsApi, "list")
      .mockRejectedValueOnce(new Error("failed"))
      .mockResolvedValueOnce({ items: [], nextCursor: null });
    renderCenter();
    await userEvent.click(
      await screen.findByRole("button", { name: "Notifications, 101 unread" }),
    );
    expect(
      await screen.findByText("Notifications could not be loaded."),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText(
      "You’re all caught up. New workspace notifications will appear here.",
    );
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("closes on Escape and restores focus to the bell", async () => {
    vi.spyOn(operationsNotificationsApi, "list").mockResolvedValue({
      items: [],
      nextCursor: null,
    });
    renderCenter();
    const trigger = await screen.findByRole("button", {
      name: "Notifications, 101 unread",
    });
    await userEvent.click(trigger);
    expect(
      await screen.findByRole("dialog", { name: "Notifications" }),
    ).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Notifications" })).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it("renders a Telegram reauthentication alert in red", async () => {
    vi.spyOn(operationsNotificationsApi, "list").mockResolvedValue({
      items: [
        {
          ...item("telegram-reauth", "HIGH"),
          type: "TELEGRAM_ACCOUNT_REAUTH_REQUIRED",
          copyKey: "telegram.notification.accountReauthRequired",
          title: "Telegram account disconnected",
          body: "@publisher needs to be reconnected via QR.",
          targetUrl: "/telegram-channels?tab=accounts&accountTab=mtproto",
        },
      ],
      nextCursor: null,
    });
    renderCenter();
    await userEvent.click(
      await screen.findByRole("button", { name: "Notifications, 101 unread" }),
    );

    expect(await screen.findByText("Reconnect required")).toBeInTheDocument();
    expect(screen.getAllByText("Telegram account disconnected")).toHaveLength(
      2,
    );
    expect(
      screen.getByRole("link", {
        name: "Unread Telegram account disconnected",
      }),
    ).toHaveClass("bg-rose-950/25");
  });
});

describe("bell window in Russian", () => {
  beforeEach(() => {
    design.locale = "ru";
    vi.spyOn(operationsNotificationsApi, "unreadCount").mockResolvedValue({ unread: 1 });
    vi.spyOn(operationsNotificationsApi, "list").mockResolvedValue({ items: [item("one", "HIGH")], nextCursor: null });
  });
  afterEach(() => { design.locale = "en"; design.value = "classic"; vi.restoreAllMocks(); });

  it("speaks Russian on a computer in the new design", async () => {
    design.value = "v2";
    renderCenter();
    await userEvent.click(await screen.findByRole("button", { name: "Уведомления, непрочитанных: 1" }));
    expect(await screen.findByRole("dialog", { name: "Уведомления" })).toHaveTextContent(/Новых: 1.*Прочитать все.*Прочитать видимые/);
    const row = await screen.findByRole("link", { name: "Новое HIGH notification" });
    expect(row).toHaveTextContent("HIGH notificationOpen the CRM activity.");
    expect(row.querySelector("time")).toBeNull();
    expect(screen.queryByText(/Ошибка размещения|Важное/)).toBeNull();
    expect(screen.getByRole("link", { name: "Настройки уведомлений" })).toHaveAttribute("href", "/new/settings/notifications");
    expect(screen.queryByText(/unread|Mark|High priority|End of/i)).toBeNull();
  });

  it("speaks Russian in the classic design too", async () => {
    design.value = "classic";
    renderCenter();
    await userEvent.click(await screen.findByRole("button", { name: "Уведомления, непрочитанных: 1" }));
    expect(await screen.findByRole("dialog", { name: "Уведомления" })).toHaveTextContent(/Новых: 1.*Прочитать все.*Прочитать видимые/);
    expect(screen.getByRole("link", { name: "Настройки уведомлений" })).toHaveAttribute("href", "/settings/notifications");
    expect(screen.queryByText(/unread|Mark|Placement failure/i)).toBeNull();
  });
});
