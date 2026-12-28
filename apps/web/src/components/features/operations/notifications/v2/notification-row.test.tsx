import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { OperationsNotificationItem } from "@telegram-system/shared";
import { NotificationRow } from "../notification-row";

vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => true }));

const notification: OperationsNotificationItem = {
  id: "alert", workspaceId: "workspace", recipientMemberId: "member",
  type: "TELEGRAM_ACCOUNT_REAUTH_REQUIRED", priority: "HIGH",
  copyKey: "telegram.notification.accountReauthRequired",
  title: "Telegram account disconnected", body: "Reconnect via QR", metadata: {},
  targetUrl: "/telegram-channels", readAt: null,
  createdAt: "2026-12-25T10:00:00Z", expiresAt: "2027-01-25T10:00:00Z",
  presentation: { kind: "telegram-account", accountId: "publisher", label: "@publisher", avatarUrl: "/photo.png" },
};

describe("notification row in v2", () => {
  it("removes the visible unread dot after reading", () => {
    const { rerender } = render(<NotificationRow notification={notification} onOpen={vi.fn()} />);
    expect(screen.getByTitle("Unread")).toBeVisible();
    rerender(<NotificationRow notification={{ ...notification, readAt: "2026-12-25T11:00:00Z" }} onOpen={vi.fn()} />);
    expect(screen.queryByTitle("Unread")).toBeNull();
  });

  it("keeps a red reconnect alert with the account photo and label", () => {
    render(<NotificationRow notification={notification} russian onOpen={vi.fn()} />);
    expect(screen.getByRole("img", { name: "@publisher" })).toHaveAttribute("src", "/photo.png");
    expect(screen.getByText("Telegram-аккаунт отключён")).toBeVisible();
    expect(screen.getByText("@publisher · Подключите заново по QR-коду")).toBeVisible();
    expect(screen.getByRole("img", { name: "Нужно переподключить" })).toHaveClass("bg-rose-600");
  });
});
