import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Account, TelegramChannel } from "@/lib/api";
import { MutualPromotionParticipantsEditor } from "./mutual-promotion-participants-editor";

const channel = {
  id: "channel-1",
  title: "Publisher One",
} as TelegramChannel;
const noBulkExpense = { enabled: false, accountId: "", totalAmount: "" };

describe("MutualPromotionParticipantsEditor", () => {
  it("adds channels from the multi-select and defaults them to publisher", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <MutualPromotionParticipantsEditor
        channels={[channel]}
        accounts={[] as Account[]}
        participants={[]}
        bulkExpense={noBulkExpense}
        inviteLinks={[]}
        inviteLinksLoading={false}
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Select channels" }));
    fireEvent.click(screen.getByRole("button", { name: /Publisher One/ }));
    expect(onChange).toHaveBeenLastCalledWith({
      participants: [
        expect.objectContaining({ channelId: "channel-1", role: "PUBLISHER" }),
      ],
      bulkExpense: noBulkExpense,
    });

    rerender(
      <MutualPromotionParticipantsEditor
        channels={[channel]}
        accounts={[] as Account[]}
        participants={[
          {
            channelId: "channel-1",
            role: "PUBLISHER",
            inviteLinkId: "link-1",
            accountId: "",
            amount: "",
          },
        ]}
        bulkExpense={noBulkExpense}
        inviteLinks={[]}
        inviteLinksLoading={false}
        onChange={onChange}
      />,
    );
    const role = screen.getByRole("button", { name: /Publisher$/ });
    expect(role.textContent).toContain("📣");
    fireEvent.click(role);
    const paid = screen.getByRole("option", { name: /Paid$/ });
    expect(paid.textContent).toContain("💳");
    fireEvent.click(paid);
    expect(onChange).toHaveBeenLastCalledWith({
      participants: [
        expect.objectContaining({ channelId: "channel-1", role: "PAID" }),
      ],
      bulkExpense: noBulkExpense,
    });
  });

  it("removes a selected channel through the multi-select", () => {
    const onChange = vi.fn();
    render(
      <MutualPromotionParticipantsEditor
        channels={[channel]}
        accounts={[] as Account[]}
        participants={[
          {
            channelId: "channel-1",
            role: "PUBLISHER",
            inviteLinkId: "link-1",
            accountId: "",
            amount: "",
          },
        ]}
        bulkExpense={noBulkExpense}
        inviteLinks={[]}
        inviteLinksLoading={false}
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Publisher One/ }));
    const channelButtons = screen.getAllByRole("button", {
      name: /Publisher One/,
    });
    fireEvent.click(channelButtons[channelButtons.length - 1]);
    expect(onChange).toHaveBeenCalledWith({
      participants: [],
      bulkExpense: noBulkExpense,
    });
  });

  it("shows the invite-link creator avatar like the ad-campaign selector", () => {
    render(
      <MutualPromotionParticipantsEditor
        channels={[channel]}
        accounts={[] as Account[]}
        participants={[
          {
            channelId: "channel-1",
            role: "PUBLISHER",
            inviteLinkId: "",
            accountId: "",
            amount: "",
          },
        ]}
        bulkExpense={noBulkExpense}
        inviteLinks={[
          {
            id: "link-1",
            telegramChannelId: "channel-1",
            name: "Imported MTProto link",
            url: "https://t.me/+example",
            joinedCount: 0,
            requestedCount: 0,
            isRevoked: false,
            available: true,
            unavailableReason: null,
            creatorUsername: "creator",
            creatorFirstName: "Creator",
            creatorPhotoUrl: null,
            creatorMember: {
              id: "member-1",
              name: "Creator",
              avatarPresentation: {
                type: "image",
                id: "icon-1",
                url: "https://example.com/creator.jpg",
                name: "Creator avatar",
              },
            },
          },
        ]}
        inviteLinksLoading={false}
        onChange={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Invite link: Select link" }));

    expect(screen.getByAltText("Creator")).toHaveAttribute(
      "src",
      "https://example.com/creator.jpg",
    );
  });

  it("shows paid fields at the side and renders finance account avatars", () => {
    render(
      <MutualPromotionParticipantsEditor
        channels={[channel]}
        accounts={[
          {
            id: "account-1",
            name: "Poland Card",
            currency: "PLN",
            iconPresentation: {
              type: "image",
              id: "account-icon",
              url: "https://example.com/account.jpg",
              name: "Account avatar",
            },
          } as Account,
        ]}
        participants={[
          {
            channelId: "channel-1",
            role: "PAID",
            inviteLinkId: "",
            accountId: "",
            amount: "",
          },
        ]}
        bulkExpense={noBulkExpense}
        inviteLinks={[]}
        inviteLinksLoading={false}
        onChange={() => {}}
      />,
    );

    expect(
      screen.getByRole("complementary", {
        name: "Paid participation details",
      }),
    ).toBeVisible();
    expect(screen.queryByText("Link use")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Expense account: Add later" }));
    expect(
      screen.getByRole("button", { name: /Poland Card PLN/ }),
    ).toContainHTML("https://example.com/account.jpg");
  });

  it("offers one total expense and account without overwriting per-channel drafts", () => {
    const onChange = vi.fn();
    const participant = {
      channelId: "channel-1",
      role: "PUBLISHER" as const,
      inviteLinkId: "link-1",
      accountId: "",
      amount: "",
    };
    render(
      <MutualPromotionParticipantsEditor
        channels={[channel]}
        accounts={[]}
        participants={[participant]}
        bulkExpense={noBulkExpense}
        inviteLinks={[]}
        inviteLinksLoading={false}
        onChange={onChange}
      />,
    );

    fireEvent.click(
      screen.getByRole("checkbox", { name: /All selected channels are paid/ }),
    );
    expect(onChange).toHaveBeenCalledWith({
      participants: [participant],
      bulkExpense: { ...noBulkExpense, enabled: true },
    });
  });

  it("shows the account currency next to the participation and total expense amounts", () => {
    const onChange = vi.fn();
    const account = { id: "acc-1", name: "Main", currency: "PLN" } as Account;
    const participant = {
      channelId: "channel-1",
      role: "PAID" as const,
      inviteLinkId: "link-1",
      accountId: "acc-1",
      amount: "",
    };
    const { rerender } = render(
      <MutualPromotionParticipantsEditor
        channels={[channel]}
        accounts={[account]}
        participants={[participant]}
        bulkExpense={noBulkExpense}
        inviteLinks={[]}
        inviteLinksLoading={false}
        onChange={onChange}
      />,
    );

    expect(screen.getByPlaceholderText("0.00").parentElement?.textContent).toBe(
      "PLN",
    );
    fireEvent.change(screen.getByPlaceholderText("0.00"), {
      target: { value: "12.5" },
    });
    expect(onChange).toHaveBeenLastCalledWith({
      participants: [expect.objectContaining({ amount: "12.5" })],
      bulkExpense: noBulkExpense,
    });

    rerender(
      <MutualPromotionParticipantsEditor
        channels={[channel]}
        accounts={[account]}
        participants={[{ ...participant, role: "PUBLISHER" }]}
        bulkExpense={{ enabled: true, accountId: "acc-1", totalAmount: "30" }}
        inviteLinks={[]}
        inviteLinksLoading={false}
        onChange={onChange}
      />,
    );
    expect(screen.getByPlaceholderText("0.00").parentElement?.textContent).toBe(
      "PLN",
    );
    expect((screen.getByPlaceholderText("0.00") as HTMLInputElement).value).toBe(
      "30",
    );
  });
});
