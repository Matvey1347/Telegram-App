import { fireEvent, render, screen } from "@testing-library/react";
import type { CrossPromotionPlan } from "@telegram-system/shared";
import { describe, expect, it, vi } from "vitest";
import { CrossPromotionPlanCard } from "./cross-promotion-plan-card";
import { formatDateTime } from "@/lib/date-format";
import { I18nProvider } from "@/providers/i18n-provider";
import russianAds from "@/i18n/locales/ru/ad-sales/common";

vi.mock("@/providers/workspace-jobs-provider", () => ({
  useWorkspaceJob: () => ({ job: null }),
}));
vi.mock("@/hooks/use-workspace-timezone", () => ({
  useWorkspaceTimezone: () => "Europe/Kyiv",
}));
vi.mock("@/components/icons/icon-avatar", () => ({
  IconAvatar: ({
    label,
    icon,
  }: {
    label: string;
    icon?: { type?: string; value?: string } | null;
  }) => <span>{icon?.type === "unicode" ? icon.value : label}</span>,
}));

const plan: CrossPromotionPlan = {
  id: "plan-1",
  activeJob: null,
  iconPresentation: { type: "unicode", value: "🤝" },
  kind: "DIRECT_MUTUAL",
  title: "Mentor ↔ Business",
  advertiserId: "client-1",
  advertiser: {
    id: "client-1",
    displayName: "Partner Client",
    telegramUsername: "@partner",
    photoUrl: "https://cdn.example/client.jpg",
  },
  publisherChannelIds: ["mine-1"],
  partnerChannelIds: ["partner-1"],
  targets: [
    {
      telegramChannelId: "promoted-1",
      promoId: "promo-1",
      inviteLinkId: "link-1",
    },
  ],
  publicationPost: {
    title: "Partner post",
    text: "Post body",
    imageUrls: [],
    buttonRows: [],
    publisherPlacements: [
      {
        telegramChannelId: "mine-1",
        scheduledAt: "2026-09-15T08:00:00.000Z",
      },
    ],
    partnerPlacements: [
      {
        telegramChannelId: "partner-1",
        scheduledAt: "2026-09-15T14:00:00.000Z",
      },
    ],
  },
  scheduledAt: "2026-09-15T08:00:00.000Z",
  trackingEndsAt: null,
  status: "SCHEDULED",
  lastError: null,
  placementPostIds: [
    {
      telegramChannelId: "mine-1",
      managedPostId: "post-1",
      postGroupId: "group-1",
    },
  ],
  baselineTargetCounters: [],
  baselinePublisherSubscribers: [],
  targetResults: [
    {
      telegramChannelId: "promoted-1",
      inviteLinkId: "link-1",
      title: "Mentor",
      photoUrl: "https://cdn.example/promoted.jpg",
      promoId: "promo-1",
      promoTitle: "Calm mind",
      promoIconPresentation: { type: "unicode", value: "💎" },
      inviteLinkUrl: "https://t.me/+track",
      inviteLinkTotalJoinedCount: 20,
      inviteLinkTotalRequestedCount: 5,
      joinedCount: 10,
      requestedCount: 3,
      peakRequestedCount: 15,
      currentJoinedCount: 20,
      currentRequestedCount: 5,
    },
  ],
  publisherResults: [
    {
      telegramChannelId: "mine-1",
      title: "My Publisher",
      photoUrl: "https://cdn.example/mine.jpg",
      subscribersLost: 2,
      postViews: 120,
      postReactions: 8,
    },
  ],
  partnerResults: [
    {
      telegramChannelId: "partner-1",
      title: "Partner Publisher",
      photoUrl: "https://cdn.example/partner.jpg",
    },
  ],
  createdAt: "2026-09-13T10:00:00.000Z",
  updatedAt: "2026-09-13T10:00:00.000Z",
};

describe("CrossPromotionPlanCard", () => {
  it("only offers recovery for the pending publication that owns the interrupted claim", () => {
    const pendingPlacements = [
      { id: "first", side: "MINE" as const, placements: [{ telegramChannelId: "mine-1", scheduledAt: "2035-01-01T10:00:00Z" }], createdAt: plan.createdAt },
      { id: "second", side: "MINE" as const, placements: [{ telegramChannelId: "other", scheduledAt: "2035-01-01T11:00:00Z" }], createdAt: plan.createdAt },
    ];
    render(<CrossPromotionPlanCard plan={{ ...plan, additionInterrupted: true, recoveryPendingId: "first", pendingPlacements }} onEdit={vi.fn()} onDelete={vi.fn()} onDismissPending={vi.fn()} onCompletePending={vi.fn()} v2 />);
    expect(screen.getByRole("button", { name: /Add post.*My Publisher/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: /Add post.*Channel other/ })).toBeDisabled();
    expect(screen.getByText("The addition was interrupted. Check the post and time before retrying this publication.")).toBeVisible();
  });

  it("opens the specific partner debt to add its promo", () => {
    const pending = { id: "partner-debt", side: "PARTNER" as const, placements: [], targetChannelId: "outside", channelTitles: { outside: "Partner channel" }, createdAt: plan.createdAt };
    const complete = vi.fn();
    render(<CrossPromotionPlanCard plan={{ ...plan, pendingPlacements: [pending] }} onEdit={vi.fn()} onDelete={vi.fn()} onDismissPending={vi.fn()} onCompletePending={complete} v2 />);
    fireEvent.click(screen.getByRole("button", { name: /Add post.*Partner channel/ }));
    expect(complete).toHaveBeenCalledWith(pending);
  });

  it("offers partner completion without permission to schedule posts", () => {
    const pendingPlacements = [
      { id: "mine", side: "MINE" as const, placements: [], createdAt: plan.createdAt },
      { id: "partner", side: "PARTNER" as const, placements: [], createdAt: plan.createdAt },
    ];
    render(<CrossPromotionPlanCard plan={{ ...plan, pendingPlacements }} onEdit={vi.fn()} onDelete={vi.fn()} onDismissPending={vi.fn()} onCompletePending={vi.fn()} canSchedule={false} v2 />);
    expect(screen.getAllByRole("button", { name: /Add post/ })).toHaveLength(1);
    expect(screen.getByRole("button", { name: /Add post.*Partner publication/ })).toBeVisible();
  });
  it("shows channel names supplied with a debt even when the channel is not in the plan's results", () => {
    const pending = { id: "pending", side: "PARTNER" as const, placements: [], targetChannelId: "outside", channelTitles: { outside: "Partner channel" }, createdAt: plan.createdAt };
    render(<CrossPromotionPlanCard plan={{ ...plan, pendingPlacements: [pending] }} onEdit={vi.fn()} onDelete={vi.fn()} onDismissPending={vi.fn()} v2 />);
    expect(screen.getByRole("button", { name: /No longer needed.*Partner channel/ })).toBeVisible();
  });
  it("lets the user select the specific pending publication that is no longer needed", () => {
    const pendingPlacements = [
      { id: "first", side: "MINE" as const, placements: [{ telegramChannelId: "mine-1", scheduledAt: "2026-09-15T08:00:00.000Z" }], createdAt: plan.createdAt },
      { id: "second", side: "PARTNER" as const, placements: [], targetChannelId: "promoted-1", createdAt: plan.createdAt },
    ];
    const onDismissPending = vi.fn();
    render(<CrossPromotionPlanCard plan={{ ...plan, pendingPlacements }} onEdit={vi.fn()} onDelete={vi.fn()} onDismissPending={onDismissPending} v2 />);
    expect(screen.getByText("The suggested time is not reserved.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /No longer needed.*Mentor/ }));
    expect(onDismissPending).toHaveBeenCalledWith(pendingPlacements[1]);
  });
  it("names the owed publications to a reader, without buttons or advice to change the draft", () => {
    const pending = { id: "pending", side: "PARTNER" as const, placements: [], targetChannelId: "outside", channelTitles: { outside: "Partner channel" }, createdAt: plan.createdAt };
    render(<CrossPromotionPlanCard plan={{ ...plan, status: "DRAFT", lastError: null, pendingPlacements: [pending] }} v2 />);
    expect(screen.getByText(/Partner channel/)).toBeVisible();
    expect(screen.getByText("Saved draft.")).toBeVisible();
    expect(screen.queryByText(/Continue it from any device/)).toBeNull();
    expect(screen.queryByRole("button", { name: /No longer needed|Add post/ })).toBeNull();
  });
  it("shows how many publications are still owed by each side", () => {
    const pendingPlacements = [
      { id: "mine", side: "MINE" as const, placements: [], createdAt: plan.createdAt },
      { id: "partner-1", side: "PARTNER" as const, placements: [], createdAt: plan.createdAt },
      { id: "partner-2", side: "PARTNER" as const, placements: [], createdAt: plan.createdAt },
    ];
    render(<CrossPromotionPlanCard plan={{ ...plan, pendingPlacements }} onEdit={vi.fn()} onDelete={vi.fn()} v2 />);
    expect(screen.getByText("Remaining: mine 1, partner 2")).toBeInTheDocument();
  });

  it("does not show remaining publications for a plan without debts", () => {
    render(<CrossPromotionPlanCard plan={plan} onEdit={vi.fn()} onDelete={vi.fn()} v2 />);
    expect(screen.queryByText(/Remaining:/)).not.toBeInTheDocument();
  });
  it("labels direct exchanges as VP", () => {
    render(<CrossPromotionPlanCard plan={plan} onEdit={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getByText("VP")).toBeInTheDocument();
  });

  it.each(["DIRECT_MUTUAL", "OWN_CHANNELS"] as const)("opens a %s placement from the card", (kind) => {
    const onEdit = vi.fn();
    const placement = { ...plan, kind };
    render(<CrossPromotionPlanCard plan={placement} onEdit={onEdit} onDelete={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: `Open promotion ${plan.title}` }));
    expect(onEdit).toHaveBeenCalledWith(placement);
  });

  it.each(["DIRECT_MUTUAL", "OWN_CHANNELS"] as const)(
    "keeps the date in the card heading and the channel, metrics and promo in one row for %s",
    (kind) => {
      render(<CrossPromotionPlanCard plan={{ ...plan, kind }} onEdit={vi.fn()} onDelete={vi.fn()} />);
      if (kind === "OWN_CHANNELS") {
        const heading = screen.getByRole("heading", { name: plan.title });
        const date = screen.getByText(formatDateTime(plan.scheduledAt, undefined, "Europe/Kyiv"));
        expect(heading.parentElement).toContainElement(date);
        expect(date).toHaveAttribute("datetime", plan.scheduledAt);
      } else {
        expect(screen.getByRole("heading", { name: "15/9//partner" })).toBeInTheDocument();
        expect(screen.queryByText(formatDateTime(plan.scheduledAt, undefined, "Europe/Kyiv"))).not.toBeInTheDocument();
      }
      const channel = screen.getByText("Mentor");
      const row = channel.parentElement?.parentElement;
      expect(screen.getByRole("img", { name: "Joined via link: 20" }).parentElement).toBe(row);
      expect(screen.getByRole("img", { name: "Actual views: 120" }).parentElement).toBe(row);
      expect(screen.getByText("Calm mind")).toHaveClass("truncate");
      expect(screen.getByText("Calm mind").parentElement?.parentElement).toBe(row);
      expect(screen.queryByText(/promoted/i)).not.toBeInTheDocument();
    },
  );

  it("renders only the publications owned by our workspace", () => {
    const onEdit = vi.fn();
    const onDelete = vi.fn();
    render(
      <CrossPromotionPlanCard
        plan={plan}
        onEdit={onEdit}
        onDelete={onDelete}
      />,
    );

    expect(document.querySelector('img[src="https://cdn.example/client.jpg"]')).not.toBeNull();
    expect(screen.queryByText("🤝")).not.toBeInTheDocument();
    expect(screen.getByText("Scheduled")).toBeInTheDocument();
    expect(screen.queryByText("My channels")).not.toBeInTheDocument();
    expect(screen.queryByText("Partner channels")).not.toBeInTheDocument();
    expect(screen.getByText("Mentor")).toBeInTheDocument();
    expect(screen.queryByText(/promoted/i)).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Joined via link: 20" })).toHaveAttribute("title", "Joined via link: 20");
    expect(screen.getByRole("img", { name: "Peak requests: 15" })).toBeInTheDocument();
    expect(screen.queryByText(/total on link/)).not.toBeInTheDocument();
    expect(screen.queryByText(/joined.*requests/)).not.toBeInTheDocument();
    expect(screen.getByText("💎")).toBeInTheDocument();
    expect(screen.getByText("Calm mind")).toBeInTheDocument();
    expect(
      screen.queryByLabelText("Mutual-promotion result"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Partner Publisher")).not.toBeInTheDocument();
    expect(screen.queryByText("Partner")).not.toBeInTheDocument();
    expect(screen.queryByText(/My publication:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Tracking ends:/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", {
        name: "Open scheduled post for My Publisher",
      }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Actual views: 120" })).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Audience decline: −2" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "My channels: 1" }));
    expect(
      screen.getByRole("menu", { name: "My channels: 1" }),
    ).toHaveTextContent("My Publisher");

    fireEvent.click(
      screen.getByRole("button", { name: "Actions for Mentor ↔ Business" }),
    );
    expect(
      screen.queryByRole("menuitem", { name: "Combine published cards" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: "Add new integration" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("menuitem", { name: "Edit promotion" }));
    expect(onEdit).toHaveBeenCalledTimes(1);

    fireEvent.click(
      screen.getByRole("button", { name: "Actions for Mentor ↔ Business" }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it("splits the total from our placements across the three promoted channels", () => {
    const targetResults = Array.from({ length: 3 }, (_, index) => ({
      ...plan.targetResults[0],
      telegramChannelId: `channel-${index}`,
      inviteLinkId: `link-${index}`,
      title: `Promoted channel ${index}`,
    }));
    render(<CrossPromotionPlanCard plan={{
      ...plan, targetResults,
      publisherResults: [{ ...plan.publisherResults[0], postViews: 7_801 }],
    }} onEdit={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getAllByRole("img", { name: "Allocated placement views: 2,600" })).toHaveLength(2);
    expect(screen.getByRole("img", { name: "Allocated placement views: 2,601" })).toBeInTheDocument();
  });

  it("opens the selected promo from the compact placement result", () => {
    const onOpenPromo = vi.fn();
    render(
      <CrossPromotionPlanCard
        plan={plan}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onOpenPromo={onOpenPromo}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Calm mind/ }));
    expect(onOpenPromo).toHaveBeenCalledWith("promo-1");
  });

  it("renders multiple results for the same channel without duplicate React keys", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const duplicateChannelPlan: CrossPromotionPlan = {
      ...plan,
      targetResults: [
        ...plan.targetResults,
        {
          ...plan.targetResults[0],
          inviteLinkId: "link-2",
          promoId: "promo-2",
          promoTitle: "Second placement",
        },
      ],
    };

    render(
      <CrossPromotionPlanCard
        plan={duplicateChannelPlan}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    expect(screen.getAllByText("Mentor")).toHaveLength(2);
    expect(
      consoleError.mock.calls.some(([message]) =>
        String(message).includes("Encountered two children with the same key"),
      ),
    ).toBe(false);
    consoleError.mockRestore();
  });

  it("does not repeat a CRM username already used as the client name", () => {
    render(
      <CrossPromotionPlanCard
        plan={{
          ...plan,
          advertiser: {
            ...plan.advertiser!,
            displayName: "@A20_admin",
            telegramUsername: "a20_admin",
            photoUrl: null,
          },
        }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    expect(screen.getByRole("heading", { name: "15/9//a20_admin" })).toBeInTheDocument();
    expect(screen.queryByText("@A20_admin")).not.toBeInTheDocument();
    expect(document.querySelector('img[src="https://t.me/i/userpic/320/a20_admin.jpg"]')).not.toBeNull();
  });

  it("shows only the placement result after tracking is completed", () => {
    render(
      <CrossPromotionPlanCard
        plan={{ ...plan, status: "COMPLETED" }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    expect(screen.getByRole("img", { name: "Joined via link: 20" })).toBeInTheDocument();
    expect(screen.getByText("20")).toBeInTheDocument();
    expect(screen.queryByText(/at tracking end/)).not.toBeInTheDocument();
  });

  it("shows only owned publishing channels for own-channel promotion", () => {
    render(
      <CrossPromotionPlanCard
        plan={{ ...plan, kind: "OWN_CHANNELS" }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    expect(screen.getByText("My channels")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "My channels: 1" })).toBeInTheDocument();
    expect(screen.queryByText("Partner channels")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Partner channels/ })).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Joined via link: 20" })).toBeInTheDocument();
  });

  it("identifies still-published posts on a completed own-channel promotion", () => {
    render(
      <CrossPromotionPlanCard
        plan={{
          ...plan,
          kind: "OWN_CHANNELS",
          status: "COMPLETED",
          placementPostIds: [{ telegramChannelId: "mine-1", managedPostId: "post-1", isPublishedInTelegram: true }],
        }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.getByText("Posts remain published")).toBeVisible();
    expect(screen.getByRole("button", { name: "My channels: 1" })).toBeVisible();
    expect(screen.getByText("Mentor").parentElement).not.toHaveClass("border");
    expect(screen.getByText("Calm mind").parentElement).toHaveClass("border");
  });

  it("shows the actual own-channel placement time instead of a stale plan time", () => {
    const actualTime = "2026-09-21T15:10:00.000Z";
    render(
      <CrossPromotionPlanCard
        plan={{
          ...plan,
          kind: "OWN_CHANNELS",
          scheduledAt: "2026-09-21T06:10:00.000Z",
          publicationPost: {
            ...plan.publicationPost,
            publisherPlacements: [{ telegramChannelId: "mine-1", scheduledAt: actualTime }],
          },
        }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(
      screen.getByText(formatDateTime(actualTime, undefined, "Europe/Kyiv")),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        formatDateTime("2026-09-21T06:10:00.000Z", undefined, "Europe/Kyiv"),
      ),
    ).not.toBeInTheDocument();
  });

  it("shows direct-exchange times in the workspace timezone", () => {
    render(
      <CrossPromotionPlanCard
        plan={{
          ...plan,
          scheduledAt: "2026-10-02T15:10:00.000Z",
        }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    expect(screen.getByRole("heading", { name: "2/10//partner" })).toBeInTheDocument();
    expect(screen.queryByText(formatDateTime("2026-10-02T15:10:00.000Z", undefined, "Europe/Kyiv"))).not.toBeInTheDocument();
  });

  it("shows the progress of the job creating a plan instead of offering to continue it", () => {
    const unfinished: CrossPromotionPlan = {
      ...plan,
      status: "DRAFT",
      lastError: "Telegram did not answer in time.",
    };
    const card = (activeJob: CrossPromotionPlan["activeJob"]) => (
      <CrossPromotionPlanCard
        plan={{ ...unfinished, activeJob }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onResume={vi.fn()}
      />
    );
    const openMenu = () =>
      fireEvent.click(
        screen.getByRole("button", { name: `Actions for ${plan.title}` }),
      );

    const { rerender } = render(
      card({
        id: "job-1",
        kind: "cross_promotion.schedule",
        status: "RUNNING",
        progress: { phase: "CREATING_POSTS", completed: 1, total: 3, failed: 0 },
      }),
    );
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuetext",
      "1 / 3",
    );
    expect(
      screen.queryByText("This placement was not scheduled."),
    ).not.toBeInTheDocument();
    openMenu();
    expect(screen.queryByText("Continue scheduling")).not.toBeInTheDocument();
    expect(screen.getByText("Delete")).toBeInTheDocument();

    // The job is over and the list read again: the plan speaks for itself.
    rerender(card(null));
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(
      screen.getByText("This placement was not scheduled."),
    ).toBeInTheDocument();
    if (!screen.queryByText("Delete")) openMenu();
    expect(screen.getByText("Continue scheduling")).toBeInTheDocument();
  });

  it("shows what has to be checked by hand on a finished promotion", () => {
    render(<CrossPromotionPlanCard plan={{ ...plan, status: "COMPLETED", lastError: "Post was not found. Check the channel." }} onEdit={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Check the channel.");
  });

  it("warns about an interrupted addition without offering to continue scheduling", () => {
    render(<CrossPromotionPlanCard plan={{ ...plan, status: "DRAFT", lastError: "Scheduling was interrupted", additionInterrupted: true }} onEdit={vi.fn()} onDelete={vi.fn()} onResume={vi.fn()} />);
    expect(screen.getByText(/may have been sent to Telegram/i)).toBeInTheDocument();
    expect(screen.queryByText("This placement was not scheduled.")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: `Actions for ${plan.title}` }));
    expect(screen.queryByText("Continue scheduling")).not.toBeInTheDocument();
  });

  it("shows the interrupted-addition warning in Russian", () => {
    render(<I18nProvider initialLocale="ru" preloadedCatalogs={{ "ad-sales/common": russianAds }}><CrossPromotionPlanCard plan={{ ...plan, additionInterrupted: true }} onEdit={vi.fn()} onDelete={vi.fn()} /></I18nProvider>);
    expect(screen.getByRole("alert")).toHaveTextContent("Пост мог уйти в Telegram");
    expect(screen.getByRole("alert")).toHaveTextContent("повтор недоступен до сверки");
  });

  it("has no move-time or refresh-invite-links items in the actions menu (R255)", () => {
    const later = new Date(Date.now() + 90 * 60_000).toISOString();
    const movable: CrossPromotionPlan = {
      ...plan,
      publicationPost: {
        ...plan.publicationPost,
        publisherPublications: [
          { id: "pub-1", post: plan.publicationPost, placements: [{ telegramChannelId: "mine-1", scheduledAt: later }] },
        ],
      },
    };
    // The removed handlers, passed the way the old page did, must render nothing.
    const legacyHandlers = { onMoveTime: vi.fn(), onRefreshInviteLinks: vi.fn() } as object;
    render(
      <CrossPromotionPlanCard plan={movable} onEdit={vi.fn()} onDelete={vi.fn()} onSendToBot={vi.fn()} {...legacyHandlers} />,
    );
    if (!screen.queryByText("Delete")) {
      fireEvent.click(screen.getByRole("button", { name: `Actions for ${plan.title}` }));
    }
    expect(screen.getByText("Edit promotion")).toBeInTheDocument();
    expect(screen.getByText("Delete")).toBeInTheDocument();
    expect(screen.queryByText("Move publication time")).not.toBeInTheDocument();
    expect(screen.queryByText("Refresh invite-link data")).not.toBeInTheDocument();
  });

  describe("R258 partner card", () => {
    const auto: CrossPromotionPlan = { ...plan, title: "Partner · 15/9" };

    it("places publishing channels in the heading in the standard card", () => {
      render(<CrossPromotionPlanCard plan={auto} onEdit={vi.fn()} onDelete={vi.fn()} />);
      const heading = screen.getByRole("heading", { name: "15/9//partner" });
      expect(heading.parentElement).toContainElement(screen.getByRole("button", { name: "My channels: 1" }));
      expect(screen.queryByRole("button", { name: "My channels: 1" })?.parentElement?.parentElement).toHaveClass("order-2", "sm:order-none");
      expect(heading).toHaveClass("min-w-16", "flex-1");
    });

    it("places the publishing channels in the heading and leaves the results unshaded in v2", () => {
      render(<CrossPromotionPlanCard plan={auto} onEdit={vi.fn()} onDelete={vi.fn()} v2 />);
      const heading = screen.getByRole("heading", { name: "15/9//partner" });
      expect(heading.parentElement).toContainElement(screen.getByLabelText("Channels: 1"));
      expect(screen.getByText("Mentor").closest("[data-promotion-results]")).toHaveStyle({ background: "transparent", border: "0px" });
    });

    it.each([["auto title", auto], ["legacy title", plan]] as const)(
      "shows the partner avatar and «d/m//nick» without nick or date rows for a %s",
      (_name, value) => {
        render(<CrossPromotionPlanCard plan={value} onEdit={vi.fn()} onDelete={vi.fn()} />);
        const heading = screen.getByRole("heading", { name: "15/9//partner" });
        expect(heading.parentElement?.querySelector('img[src="https://cdn.example/client.jpg"]')).not.toBeNull();
        expect(screen.queryByText("🤝")).not.toBeInTheDocument();
        expect(screen.queryByText("Partner Client · @partner")).not.toBeInTheDocument();
        expect(screen.queryByText(formatDateTime(plan.scheduledAt, undefined, "Europe/Kyiv"))).not.toBeInTheDocument();
      },
    );

    it("falls back to the nick initial when the partner has no photo URL", () => {
      const noPhoto = { ...plan, advertiser: { ...plan.advertiser!, photoUrl: null, telegramUsername: null }, partnerTelegramUsername: null };
      render(<CrossPromotionPlanCard plan={noPhoto} onEdit={vi.fn()} onDelete={vi.fn()} />);
      const heading = screen.getByRole("heading", { name: "15/9//Partner Client" });
      expect(heading.previousElementSibling?.querySelector("img")).toBeNull();
      expect(heading.previousElementSibling).toHaveTextContent("P");
      expect(heading.previousElementSibling).not.toHaveTextContent("USER");
    });

    it("falls back to the nick initial when the photo fails to load", () => {
      render(<CrossPromotionPlanCard plan={auto} onEdit={vi.fn()} onDelete={vi.fn()} />);
      const heading = screen.getByRole("heading", { name: "15/9//partner" });
      fireEvent.error(heading.previousElementSibling!.querySelector("img")!);
      expect(heading.previousElementSibling?.querySelector("img")).toBeNull();
      expect(heading.previousElementSibling).toHaveTextContent(/^p$/);
      expect(heading.previousElementSibling).not.toHaveTextContent("USER");
    });

    it.each([false, true])("gives an own-channel title the first row and puts the badge, date and channels below it (v2: %s)", (v2) => {
      render(<CrossPromotionPlanCard plan={{ ...auto, kind: "OWN_CHANNELS" }} onEdit={vi.fn()} onDelete={vi.fn()} v2={v2} />);
      const heading = screen.getByRole("heading", { name: "Partner · 15/9" });
      expect(heading).toHaveClass("flex-1", "min-w-16");
      const below = [...heading.parentElement!.children].filter((element) => element.classList.contains("order-2"));
      expect(below).toHaveLength(3);
      expect(below[2]).toContainElement(screen.getByRole("button", { name: v2 ? "Channels: 1" : "My channels: 1" }));
    });

    it("keeps the stored title and the date for own-channel promotions", () => {
      render(<CrossPromotionPlanCard plan={{ ...auto, kind: "OWN_CHANNELS" }} onEdit={vi.fn()} onDelete={vi.fn()} />);
      expect(screen.getByRole("heading", { name: "Partner · 15/9" })).toBeInTheDocument();
      expect(screen.getByText(formatDateTime(plan.scheduledAt, undefined, "Europe/Kyiv"))).toBeInTheDocument();
    });

    it("wraps on narrow screens: no nowrap, card and rows can shrink", () => {
      const { container } = render(<CrossPromotionPlanCard plan={auto} onEdit={vi.fn()} onDelete={vi.fn()} />);
      expect(container.querySelector("article")).toHaveClass("min-w-0", "max-w-full");
      const stat = screen.getByRole("img", { name: "Peak requests: 15" });
      expect(stat).toHaveClass("max-w-full");
      expect(stat).not.toHaveClass("whitespace-nowrap");
      expect(stat.querySelector("span.break-words")).not.toBeNull();
      expect(stat.querySelector(".truncate")).toBeNull();
      expect(container.querySelector(".overflow-x-auto, .overflow-x-scroll")).toBeNull();
    });
  });
});
