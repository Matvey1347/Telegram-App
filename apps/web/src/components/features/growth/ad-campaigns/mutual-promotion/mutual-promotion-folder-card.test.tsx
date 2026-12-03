import type { MutualPromotionFolderListItem } from "@telegram-system/shared";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { MutualPromotionFolderCard } from "./mutual-promotion-folder-card";

const folder = {
  id: "folder-1",
  title: "September campaign",
  status: "ACTIVE",
  startsAt: "2026-09-08T17:00:00.000Z",
  endsAt: "2026-09-10T20:00:00.000Z",
  participantCount: 4,
  publisherCount: 2,
  paidCount: 2,
  postCount: 5,
  channels: [
    {
      id: "channel-1",
      title: "Channel One",
      username: "channel_one",
      photoUrl: "https://example.com/one.jpg",
      role: "PUBLISHER",
      stats: {
        currentJoinedCount: 25, peakRequestedCount: 9,
        inviteLinkTotalCount: 31,
        acquiredCount: 4,
        joinedCount: 27,
        unsubscribedCount: 63,
        subscriberPrice: null,
        currency: null,
      },
      kpi: {
        currency: "UAH",
        targetFrom: null,
        targetTo: 9,
        acceptableFrom: null,
        acceptableTo: null,
        stopFrom: 12,
        stopTo: null,
      },
    },
    {
      id: "channel-2",
      title: "Channel Two",
      username: null,
      photoUrl: "https://example.com/two.jpg",
      role: "PAID",
      stats: {
        currentJoinedCount: 29, peakRequestedCount: 12,
        inviteLinkTotalCount: 35,
        acquiredCount: 6,
        joinedCount: 29,
        unsubscribedCount: 33,
        subscriberPrice: 250 / 29,
        currency: "UAH",
      },
      kpi: {
        currency: "UAH",
        targetFrom: null,
        targetTo: 9,
        acceptableFrom: null,
        acceptableTo: null,
        stopFrom: 12,
        stopTo: null,
      },
    },
    {
      id: "channel-3",
      title: "Channel Three",
      username: null,
      photoUrl: "https://example.com/three.jpg",
      role: "PAID",
      stats: {
        currentJoinedCount: 22, peakRequestedCount: 7,
        inviteLinkTotalCount: 28,
        acquiredCount: 2,
        joinedCount: 26,
        unsubscribedCount: 23,
        subscriberPrice: 250 / 26,
        currency: "UAH",
      },
      kpi: {
        currency: "UAH",
        targetFrom: null,
        targetTo: 9,
        acceptableFrom: null,
        acceptableTo: null,
        stopFrom: 12,
        stopTo: null,
      },
    },
    {
      id: "channel-4",
      title: "Channel Four",
      username: null,
      photoUrl: "https://example.com/four.jpg",
      role: "PUBLISHER",
      stats: {
        currentJoinedCount: 30, peakRequestedCount: 6,
        inviteLinkTotalCount: 34,
        acquiredCount: 4,
        joinedCount: 30,
        unsubscribedCount: 57,
        subscriberPrice: null,
        currency: null,
      },
      kpi: {
        currency: "UAH",
        targetFrom: null,
        targetTo: 9,
        acceptableFrom: null,
        acceptableTo: null,
        stopFrom: 12,
        stopTo: null,
      },
    },
  ],
} as never;

describe("MutualPromotionFolderCard", () => {
  it("exposes folder actions from the three-dot menu", async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    const onDelete = vi.fn();
    render(
      <MutualPromotionFolderCard
        folder={{ ...(folder as object), status: "DRAFT" } as never}
        onOpen={vi.fn()}
        onEdit={onEdit}
        onDelete={onDelete}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "Actions for September campaign" }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Edit folder" }));
    expect(onEdit).toHaveBeenCalledTimes(1);

    await user.click(
      screen.getByRole("button", { name: "Actions for September campaign" }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Delete folder" }));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it("opens from the whole card surface but not from channel controls", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(<MutualPromotionFolderCard folder={folder} onOpen={onOpen} />);

    const cardTrigger = screen.getByRole("button", {
      name: "Open folder September campaign",
    });
    expect(cardTrigger).toHaveClass("absolute", "inset-0", "rounded-2xl");
    expect(cardTrigger).toHaveClass(
      "focus-visible:!outline-none",
      "focus-visible:ring-inset",
    );
    expect(cardTrigger).not.toHaveClass("rounded-t-2xl");

    await user.click(cardTrigger);
    expect(onOpen).toHaveBeenCalledTimes(1);

    await user.click(
      within(screen.getByLabelText("Channel performance")).getByText(
        "Channel One",
      ),
    );
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("shows each role and its metrics with subscriber-price details", async () => {
    const user = userEvent.setup();
    render(<MutualPromotionFolderCard folder={folder} onOpen={vi.fn()} />);

    expect(screen.getByText("Active")).toHaveClass("text-emerald-200");
    expect(screen.getByRole("article").className).not.toContain("shadow-[");
    expect(screen.getAllByRole("presentation")).toHaveLength(4);
    const performance = screen.getByLabelText("Channel performance");
    expect(within(performance).getByText("29")).toBeInTheDocument();
    expect(within(performance).getAllByText("Peak requests")).toHaveLength(4);
    expect(within(performance).queryByText("33")).not.toBeInTheDocument();
    expect(within(performance).getByText("8.62 UAH")).toBeInTheDocument();
    expect(within(performance).getByText("8.62 UAH")).toHaveClass(
      "text-emerald-300",
    );
    expect(within(performance).getByText("9.62 UAH")).toHaveClass(
      "text-yellow-300",
    );
    expect(within(performance).getAllByText("💳 Paid")).toHaveLength(2);
    expect(within(performance).getAllByText("📣 Publisher")).toHaveLength(2);
    expect(
      within(performance).queryByText("Link total (joined + requests)"),
    ).not.toBeInTheDocument();
    expect(
      within(performance).getAllByText("Joined via link"),
    ).toHaveLength(4);
    expect(
      within(performance).getAllByText("Estimated unsubscribes ≈"),
    ).toHaveLength(2);
    expect(within(performance).getAllByText("Price")).toHaveLength(2);

    await user.hover(within(performance).getByText("8.62 UAH"));
    expect(await screen.findByText("KPI (UAH)")).toBeInTheDocument();
    expect(screen.getByText("target to 9.00 UAH")).toBeInTheDocument();
    expect(screen.getByText("ok 9.00–12.00 UAH")).toBeInTheDocument();
    expect(screen.getByText("stop from 12.00 UAH")).toBeInTheDocument();
    expect(screen.getByText("08/09/2026, 19:00").parentElement).toHaveClass(
      "flex-wrap",
    );
    expect(
      screen.getByRole("button", { name: "Open folder September campaign" }),
    ).not.toHaveClass("focus-visible:ring-blue-500");
    expect(
      screen.queryByRole("button", {
        name: "View 4 channels in September campaign",
      }),
    ).toBeNull();

    expect(screen.queryByText("Posts")).not.toBeInTheDocument();
    expect(screen.queryByText("Publishers")).not.toBeInTheDocument();
  });

  it("shows the period once and omits a redundant completed status", () => {
    render(
      <MutualPromotionFolderCard
        folder={{ ...(folder as MutualPromotionFolderListItem), title: "Network // 2026-09-08 — 2026-09-10", status: "COMPLETED" }}
        onOpen={vi.fn()}
      />,
    );
    expect(screen.getByRole("heading", { name: "Network" })).toBeInTheDocument();
    expect(screen.getByText("08/09/2026, 19:00")).toBeInTheDocument();
    expect(screen.queryByText("Completed")).not.toBeInTheDocument();
    expect(screen.queryByText("Active")).not.toBeInTheDocument();
  });
});
