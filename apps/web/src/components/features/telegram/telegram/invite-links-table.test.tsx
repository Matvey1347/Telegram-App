import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { InviteLinksTable } from "@/components/features/telegram/telegram/invite-links-table";
import { syncProgressToToast } from "@/lib/progress";
import type { TelegramInviteLink } from "@/lib/api";

function renderWithQuery(ui: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

describe("InviteLinksTable", () => {
  it("shows left count and unsubscribe percent from the admin-log ledger", () => {
    const link: TelegramInviteLink = {
      id: "link-3",
      telegramChannelId: "channel-1",
      name: "Ledger Link",
      url: "https://t.me/+ledger",
      joinedCount: 8,
      requestedCount: 0,
      isRevoked: false,
      membership: { joined: 8, left: 2, unsubscribePercent: 25 },
    };
    const none: TelegramInviteLink = {
      ...link,
      id: "link-4",
      name: "No ledger",
      url: "https://t.me/+none",
      membership: { joined: 0, left: 0, unsubscribePercent: null },
    };

    renderWithQuery(<InviteLinksTable links={[link, none]} />);

    expect(screen.getAllByText("2 left · 25.0% unsubscribed")).toHaveLength(1);
    expect(screen.queryAllByText(/\d left/)).toHaveLength(1);
  });

  it("renders linked and unlinked creators with joined/requested counts", () => {
    const links: TelegramInviteLink[] = [
      {
        id: "link-1",
        telegramChannelId: "channel-1",
        name: "Owner Link",
        url: "https://t.me/+owner_link",
        joinedCount: 11,
        requestedCount: 0,
        isRevoked: false,
        createsJoinRequest: false,
        creatorMember: {
          id: "member-1",
          role: "admin",
          telegramUsername: "owner_admin",
          avatarPresentation: null,
          user: { id: "user-1", name: "Owner Admin" },
        },
      },
      {
        id: "link-2",
        telegramChannelId: "channel-1",
        name: "Sasha Link",
        url: "https://t.me/+sasha_link",
        joinedCount: 13,
        requestedCount: 4,
        isRevoked: true,
        createsJoinRequest: true,
        creatorUsername: "sasha_admin",
        creatorFirstName: "Sasha",
        creatorLastName: "Admin",
        creatorMember: null,
      },
    ];

    renderWithQuery(<InviteLinksTable links={links} />);

    expect(screen.getByText(/Created by Owner Admin/)).toBeInTheDocument();
    expect(screen.getByText(/Created by Sasha Admin/)).toBeInTheDocument();
    expect(screen.getByText("https://t.me/+owner_link")).toBeInTheDocument();
    expect(screen.getByText("https://t.me/+sasha_link")).toBeInTheDocument();
    expect(screen.getByText("11")).toBeInTheDocument();
    expect(screen.getByText("13")).toBeInTheDocument();
    expect(screen.getByText("4")).toBeInTheDocument();
    expect(screen.getAllByText("pending requests")).toHaveLength(1);
    expect(screen.getByText("Revoked")).toBeInTheDocument();
    expect(screen.queryByText("Join requests")).not.toBeInTheDocument();
  });

  it("hides empty imported mtproto placeholders but keeps ones with requests", () => {
    const links: TelegramInviteLink[] = [
      {
        id: "link-hidden",
        telegramChannelId: "channel-1",
        name: "Imported MTProto link",
        url: "https://t.me/+hidden",
        joinedCount: 0,
        requestedCount: 0,
        isRevoked: false,
        createsJoinRequest: false,
        creatorMember: null,
      },
      {
        id: "link-visible",
        telegramChannelId: "channel-1",
        name: "Imported MTProto link",
        url: "https://t.me/+visible",
        joinedCount: 0,
        requestedCount: 2,
        isRevoked: false,
        createsJoinRequest: true,
        creatorMember: null,
      },
    ];

    renderWithQuery(<InviteLinksTable links={links} />);

    expect(screen.queryByText("https://t.me/+hidden")).not.toBeInTheDocument();
    expect(screen.getByText("https://t.me/+visible")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
  });
});

describe("syncProgressToToast", () => {
  it("uses inner invite-link phase progress sequentially", () => {
    const discovering = syncProgressToToast({
      id: "sync-1",
      title: "Sync Channel",
      item: {
        phase: "discovering_invite_admins",
        message: "Discovering invite-link creators",
      },
      current: 2,
      total: 8,
    });
    const loading = syncProgressToToast({
      id: "sync-1",
      title: "Sync Channel",
      item: {
        phase: "loading_invite_links",
        message: "Loading invite links 1/24",
        stageCurrent: 1,
        stageTotal: 24,
      },
      current: 2,
      total: 8,
    });

    expect(discovering.current).toBeUndefined();
    expect(discovering.total).toBeUndefined();
    expect(loading.current).toBe(1);
    expect(loading.total).toBe(24);
    expect(loading.message).toBe("Loading invite links 1/24");
  });
});
