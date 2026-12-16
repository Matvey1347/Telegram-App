import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import type {
  TelegramAdSale,
  TelegramAdSaleListItem,
} from "@telegram-system/shared";
import {
  adSaleClientLabel,
  advertiserAvatarUrl,
  SalesTab,
} from "./ad-sales-sales-tab";
import { ToastProvider } from "@/providers/toast-provider";
import { telegramAdSalesApi } from "@/lib/api";

function renderSales(tab: ReactElement) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>{tab}</ToastProvider>
    </QueryClientProvider>,
  );
}

vi.mock("@/components/icons/icon-avatar", () => ({
  IconAvatar: ({ label, icon }: { label?: string; icon?: { url?: string } }) => (
    <span role="img" aria-label={label}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img alt={label} src={icon?.url} />
    </span>
  ),
}));

describe("SalesTab", () => {
  it("uses the persisted CRM avatar instead of constructing a public Telegram URL", () => {
    expect(
      advertiserAvatarUrl({
        advertiserSummary: {
          displayName: "A20_admin",
          telegramUsername: "A20_admin",
          photoUrl: "https://cdn.example/a20.jpg",
          avatarPresentation: null,
        },
      } as TelegramAdSaleListItem),
    ).toBe("https://cdn.example/a20.jpg");
  });

  it("shows one canonical label for the same linked client", () => {
    const linkedClient = {
      advertiserId: "advertiser-1",
      advertiserName: "astrakarmaved",
      advertiserTelegram: "astrakarmaved",
      advertiserSummary: {
        displayName: "astrakarmaved",
        telegramUsername: "astrakarmaved",
      },
    };

    expect(
      adSaleClientLabel({
        ...linkedClient,
        advertiserTelegramSnapshot: "@astrakarmaved",
      } as unknown as TelegramAdSale),
    ).toBe("astrakarmaved");
    expect(
      adSaleClientLabel({
        ...linkedClient,
        advertiserTelegramSnapshot: null,
      } as unknown as TelegramAdSale),
    ).toBe("astrakarmaved");
  });

  it("shows deal details and sends the bot confirmation in one action", async () => {
    const send = vi.spyOn(telegramAdSalesApi, "sendToBot").mockResolvedValue({ status: "SENT" });
    const onOpenSale = vi.fn();
    const sale = {
      id: "sale-1",
      title: null,
      advertiserTelegramSnapshot: "@buyer",
      advertiserTelegram: null,
      advertiserNameSnapshot: null,
      advertiserName: null,
      advertiserContact: null,
      advertiserSummary: {
        displayName: "Buyer",
        telegramUsername: "buyer",
        photoUrl: null,
        avatarPresentation: {
          type: "image",
          id: "buyer-logo",
          name: "Buyer logo",
          url: "https://cdn.example/buyer-logo.png",
        },
      },
      settlementCurrency: "USD",
      origin: "REPEAT",
      assignedMember: null,
      sellerMember: {
        id: "member-1",
        name: "Matthew Kayden",
        email: "matthew@example.com",
        avatarPresentation: {
          type: "unicode",
          value: "👨🏻",
          name: null,
        },
      },
      totalPaidAmount: "100",
      displayReceived: [{ amount: "4300", currency: "UAH" }],
      payments: [
        {
          id: "payment-1",
          amount: "4100",
          currency: "UAH",
          paidAt: "2026-08-20T11:00:00.000Z",
          status: "ACTIVE",
        },
      ],
      outstandingAmount: "0",
      createdAt: "2026-08-20T10:00:00.000Z",
      placements: [
        {
          id: "placement-1",
          telegramChannelId: "channel-1",
          scheduledAt: "2026-08-28T11:30:00.000Z",
          telegramPostId: null,
          telegramPost: {
            viewsCount: 1200,
            reactionsCount: 45,
            commentsCount: 6,
            forwardsCount: 18,
          },
          publishedAt: "2026-08-28T11:49:20.075Z",
          plannedDeleteAt: "2026-08-29T11:49:20.075Z",
        },
        {
          id: "placement-2",
          telegramChannelId: "channel-2",
          scheduledAt: "2026-08-28T11:30:00.000Z",
          telegramPostId: null,
          telegramPost: {
            viewsCount: 800,
            reactionsCount: 30,
            commentsCount: 4,
            forwardsCount: 12,
          },
          publishedAt: "2026-08-28T11:49:42.408Z",
          plannedDeleteAt: "2026-08-29T11:49:42.408Z",
        },
      ],
    } as unknown as TelegramAdSale;

    renderSales(
      <SalesTab
        sales={[sale, {
          ...sale,
          id: "booking-only",
          advertiserSummary: null,
          advertiserNameSnapshot: "Booking only",
          advertiserTelegramSnapshot: null,
          placements: [{
            ...sale.placements[0],
            id: "booking-only-placement",
            status: "RESERVED",
            managedPostId: null,
            managedPost: null,
            publishedAt: null,
            telegramPostId: null,
            telegramPost: null,
            scheduledManagedAt: null,
          }],
        }]}
        channels={[
          {
            id: "channel-1",
            title: "Mentor Self-development",
            photoUrl: null,
          } as never,
          {
            id: "channel-2",
            title: "Business Patterns",
            photoUrl: null,
          } as never,
        ]}
        loading={false}
        error={null}
        page={1}
        pageSize={25}
        onPageChange={vi.fn()}
        onPageSizeChange={vi.fn()}
        search=""
        onSearchChange={vi.fn()}
        settings={undefined}
        rates={undefined}
        onOpenSale={onOpenSale}
        onDeleteSale={vi.fn()}
      />,
    );

    expect(screen.getByText("Buyer")).toBeTruthy();
    expect(screen.getByAltText("Buyer")).toHaveAttribute(
      "src",
      "https://cdn.example/buyer-logo.png",
    );
    expect(screen.getByText(/Published .*28\/08\/2026/)).toBeTruthy();
    expect(screen.queryByText(/28\/08\/2026.*→.*29\/08\/2026/)).toBeNull();
    const channelPreview = screen.getByLabelText("Show 2 placement channels");
    expect(channelPreview).toBeTruthy();
    fireEvent.click(channelPreview);
    expect(onOpenSale).not.toHaveBeenCalled();
    expect(screen.getByText("Mentor Self-development")).toBeTruthy();
    expect(screen.getByText("Business Patterns")).toBeTruthy();
    const buyer = within(screen.getByText("Buyer").closest("tr")!);
    expect(buyer.getByText("Repeat sales")).toBeTruthy();
    expect(buyer.getByText("Matthew Kayden")).toBeTruthy();
    expect(buyer.getByText("Money received")).toBeTruthy();
    expect(buyer.getByText("2/2 posts linked")).toBeTruthy();
    expect(screen.getByText("Booking only")).toBeTruthy();
    expect(screen.queryByText("0/1 posts linked")).toBeNull();
    expect(screen.queryByText("20/08/2026")).toBeNull();
    expect(buyer.getByText("4,300 UAH")).toBeTruthy();
    expect(buyer.getByLabelText("Views: 2000")).toBeTruthy();
    expect(buyer.getByLabelText("Reactions: 75")).toBeTruthy();
    expect(buyer.getByLabelText("Comments: 10")).toBeTruthy();
    expect(buyer.getByLabelText("Forwards: 30")).toBeTruthy();
    expect(screen.queryByText(/USD|4,100/)).toBeNull();
    expect(screen.queryByText("Untitled Sale")).toBeNull();
    expect(screen.queryByText("Payment status")).toBeNull();
    expect(screen.queryByText("Fulfillment status")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Actions for Buyer" }));
    expect(screen.getByRole("menuitem", { name: "Edit deal" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Send confirmation to bot" }));
    await waitFor(() => expect(send).toHaveBeenCalledWith(sale.id, expect.anything()));
    expect(screen.queryByRole("dialog", { name: "Preview bot confirmation" })).toBeNull();
    send.mockRestore();
    fireEvent.click(screen.getByRole("button", { name: "Actions for Buyer" }));
    expect(screen.getByRole("menuitem", { name: "Delete deal" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete deal" }));
    expect(
      screen.getByText(
        "The deal, its placements, finance transactions, and linked posts will be deleted from the system. Published posts will also be deleted from Telegram.",
      ),
    ).toBeTruthy();
  });

  it("collapses multiple placements for one channel into a scheduled range", () => {
    const sale = {
      id: "sale-range",
      advertiserName: "Range buyer",
      advertiserTelegramSnapshot: null,
      advertiserTelegram: null,
      advertiserNameSnapshot: null,
      advertiserContact: null,
      settlementCurrency: "UAH",
      origin: "DIRECT",
      assignedMember: null,
      totalPaidAmount: "300",
      outstandingAmount: "0",
      payments: [],
      createdAt: "2026-08-01T10:00:00.000Z",
      placements: [2, 3, 4, 5, 6].map((day) => ({
        id: `placement-${day}`,
        telegramChannelId: "channel-1",
        scheduledAt: `2026-08-0${day}T12:00:00.000Z`,
        telegramPostId: null,
        publishedAt: null,
        plannedDeleteAt: null,
        deletedAt: null,
        topDurationMinutesSnapshot: 60,
        feedDurationHoursSnapshot: 24,
        isPermanentSnapshot: false,
      })),
    } as unknown as TelegramAdSale;

    renderSales(
      <SalesTab
        sales={[sale]}
        channels={[
          {
            id: "channel-1",
            title: "Mentor Self-development",
            photoUrl: null,
          } as never,
        ]}
        loading={false}
        error={null}
        page={1}
        pageSize={25}
        onPageChange={vi.fn()}
        onPageSizeChange={vi.fn()}
        search=""
        onSearchChange={vi.fn()}
        settings={undefined}
        rates={undefined}
        onOpenSale={vi.fn()}
        onDeleteSale={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByLabelText("Show 1 placement channels"));
    expect(screen.getAllByText("Mentor Self-development")).toHaveLength(1);
    expect(screen.getByText("5 placements")).toBeTruthy();
    expect(
      screen.getByText(/Scheduled .*02\/08\/2026.*→.*06\/08\/2026/),
    ).toBeTruthy();
    expect(screen.getByText(/· 1\/24$/)).toBeTruthy();
    expect(screen.queryByLabelText("Publication pending")).toBeNull();
    expect(screen.queryByText(/Publishes in/)).toBeNull();
  });
  describe("deleting a deal", () => {
    const sale = {
      id: "sale-del",
      advertiserName: "Delete buyer",
      advertiserTelegramSnapshot: null,
      advertiserTelegram: null,
      advertiserNameSnapshot: null,
      advertiserContact: null,
      settlementCurrency: "UAH",
      origin: "DIRECT",
      assignedMember: null,
      totalPaidAmount: "0",
      outstandingAmount: "0",
      payments: [],
      createdAt: "2026-08-01T10:00:00.000Z",
      placements: [],
    } as unknown as TelegramAdSale;

    function openDelete(onDeleteSale: () => Promise<void>) {
      renderSales(
        <SalesTab
          sales={[sale]}
          channels={[]}
          loading={false}
          error={null}
          page={1}
          pageSize={25}
          onPageChange={vi.fn()}
          onPageSizeChange={vi.fn()}
          search=""
          onSearchChange={vi.fn()}
          settings={undefined}
          rates={undefined}
          onOpenSale={vi.fn()}
          onDeleteSale={onDeleteSale}
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Actions for Delete buyer" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Delete deal" }));
      fireEvent.click(screen.getByRole("button", { name: "Confirm deletion" }));
    }

    it("keeps the confirmation open with a loader until the deal is deleted", async () => {
      let release: () => void = () => undefined;
      openDelete(() => new Promise<void>((resolve) => { release = resolve; }));
      await waitFor(() => expect(document.querySelector("[data-modal-loader]")).not.toBeNull());
      expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
      release();
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    });

    it("leaves the confirmation open without a loader when deletion fails", async () => {
      const onDeleteSale = vi.fn().mockRejectedValue(new Error("nope"));
      openDelete(onDeleteSale);
      await waitFor(() => expect(onDeleteSale).toHaveBeenCalled());
      await waitFor(() => expect(document.querySelector("[data-modal-loader]")).toBeNull());
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    });
  });
});
