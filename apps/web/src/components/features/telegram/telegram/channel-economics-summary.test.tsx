import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { TelegramChannelAudienceTrend } from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import { I18nProvider } from "@/providers/i18n-provider";
import { ChannelEconomicsEditor } from "./channel-economics-editor";
import {
  getChannelBookingIndicator,
  getChannelContentHorizonIndicator,
} from "./channel-booking-indicator";
import {
  ChannelEconomicsSummary,
  sortChannelsByScale,
} from "./channel-economics-summary";

const editorMocks = vi.hoisted(() => ({
  useQuery: vi.fn(() => ({
    data: { products: [] },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  })),
  mutate: vi.fn(),
  mutateAsync: vi.fn(),
}));

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useQuery: editorMocks.useQuery,
  useMutation: () => ({
    mutate: editorMocks.mutate,
    mutateAsync: editorMocks.mutateAsync,
    isPending: false,
  }),
}));
vi.mock("@/lib/api", () => ({
  telegramChannelsApi: { updateQuiet: vi.fn() },
  telegramAdSalesApi: {
    getChannelSetup: vi.fn(),
    createProduct: vi.fn(),
    updateProduct: vi.fn(),
    deactivateProduct: vi.fn(),
  },
}));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast: vi.fn() }),
}));

const audienceTrend = {
  periodDays: 30,
  currentAt: "2026-09-07T12:00:00.000Z",
  baselineAt: "2026-08-31T12:00:00.000Z",
  metrics: {
    subscribers: {
      current: 1_100,
      previous: 1_000,
      absoluteChange: 100,
      percentChange: 10,
    },
    reach: {
      current: 450,
      previous: 500,
      absoluteChange: -50,
      percentChange: -10,
    },
    reactions: {
      current: 22,
      previous: 20,
      absoluteChange: 2,
      percentChange: 10,
    },
  },
} satisfies TelegramChannelAudienceTrend;

describe("ChannelEconomicsSummary", () => {
  it.each([
    [null, "⚠️ Free today", "text-rose-300"],
    [
      "2026-08-26T12:00:00.000Z",
      "Booked to Aug 26 · write from Aug 27",
      "text-rose-300",
    ],
    [
      "2026-08-30T12:00:00.000Z",
      "Booked to Aug 30 · write from Aug 31",
      "text-amber-300",
    ],
    [
      "2026-09-06T12:00:00.000Z",
      "Booked to Sep 6 · write from Sep 7",
      "text-neutral-500",
    ],
  ])("colors the booking horizon for %s", (lastScheduledAt, label, tone) => {
    expect(
      getChannelBookingIndicator(
        { futureScheduledTotal: lastScheduledAt ? 1 : 0, lastScheduledAt },
        new Date("2026-08-23T10:00:00"),
      ),
    ).toMatchObject({ label, tone });
  });

  it("shows the first free day even when later days are booked", () => {
    expect(
      getChannelBookingIndicator(
        {
          futureScheduledTotal: 20,
          lastScheduledAt: "2026-11-30T12:00:00.000Z",
          nextAvailableDate: "2026-08-27",
          bookedThroughDate: "2026-08-26",
        },
        new Date("2026-08-23T10:00:00"),
      ),
    ).toMatchObject({
      label: "Booked to Aug 26 · write for Aug 27",
      tone: "text-amber-300",
    });
  });

  it("shows the final content date on the channel card even with an earlier gap", () => {
    expect(
      getChannelContentHorizonIndicator(
        {
          futureScheduledTotal: 4,
          lastScheduledAt: "2026-10-20T10:10:00.000Z",
          nextAvailableDate: "2026-10-17",
          bookedThroughDate: null,
        },
        new Date("2026-10-16T10:00:00.000Z"),
      ),
    ).toMatchObject({
      label: "Content planned through Oct 20",
      compactLabel: "Oct 20",
    });
  });

  it("marks tomorrow as urgent when it is the first free day", () => {
    expect(
      getChannelBookingIndicator(
        {
          futureScheduledTotal: 1,
          lastScheduledAt: "2026-09-30T12:00:00.000Z",
          nextAvailableDate: "2026-08-24",
          bookedThroughDate: null,
        },
        new Date("2026-08-23T10:00:00"),
      ),
    ).toMatchObject({
      label: "⚠️ Free Aug 24 · write now",
      tone: "text-rose-300",
    });
  });

  it("shows today as occupied-through instead of labeling tomorrow as free", () => {
    expect(
      getChannelBookingIndicator(
        {
          futureScheduledTotal: 1,
          lastScheduledAt: "2026-09-14T18:00:00.000Z",
          nextAvailableDate: "2026-09-15",
          bookedThroughDate: null,
        },
        new Date("2026-09-14T10:00:00"),
      ),
    ).toMatchObject({
      label: "Booked to Sep 14 · write for Sep 15",
      compactLabel: "Sep 14",
      tone: "text-rose-300",
    });
  });

  it("sorts channel cards by audience scale", () => {
    const channels = [
      { id: "test", title: "Test", currentSubscribersCount: 3 },
      {
        id: "largest",
        title: "Largest",
        currentSubscribersCount: 100,
        preview: { audience: { subscribersCount: 11_695 } },
      },
      { id: "middle", title: "Middle", currentSubscribersCount: 7_719 },
    ] as TelegramChannel[];

    expect(sortChannelsByScale(channels).map((channel) => channel.id)).toEqual([
      "largest",
      "middle",
      "test",
    ]);
    expect(channels.map((channel) => channel.id)).toEqual([
      "test",
      "largest",
      "middle",
    ]);
  });

  it.each([
    [{ BOT: 0, MTPROTO: 1, UNKNOWN: 0 }, "Content scheduled via MTProto"],
    [{ BOT: 1, MTPROTO: 1, UNKNOWN: 0 }, "Content scheduled via Bot API + MTProto"],
    [{ BOT: 1, MTPROTO: 0, UNKNOWN: 1 }, "Content scheduled via Bot API + unknown"],
    [{ BOT: 0, MTPROTO: 0, UNKNOWN: 0 }, "No content scheduled"],
  ])("shows Autopilot and scheduled transport together (%j)", (scheduledTransports, label) => {
    render(<ChannelEconomicsSummary channel={{
      id: "channel-1",
      title: "Channel",
      preview: {
        financialSummary: {},
        bookingSchedule: {
          draftTotal: 7,
          aiPosting: { autopilot: "ON", newAutopilotPostsRequireBot: true, scheduledTransports },
        },
      },
    } as TelegramChannel} />);

    expect(screen.getByText("Autopilot on")).toBeInTheDocument();
    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.getByText("Bot API for new Autopilot posts")).toBeInTheDocument();
    expect(screen.getByLabelText("Drafts").parentElement).toHaveTextContent("7");
  });

  it("localizes the Resources status using the default page catalog", () => {
    render(
      <I18nProvider initialLocale="ru">
        <ChannelEconomicsSummary channel={{
          id: "channel-1",
          title: "Channel",
          preview: {
            financialSummary: {},
            bookingSchedule: {
              aiPosting: {
                autopilot: "OFF",
                newAutopilotPostsRequireBot: false,
                scheduledTransports: { BOT: 1, MTPROTO: 0, UNKNOWN: 0 },
              },
            },
          },
        } as never} />
      </I18nProvider>,
    );

    expect(screen.getByText("Автопилот выключен")).toBeInTheDocument();
    expect(screen.getByText("Контент запланирован через Bot API")).toBeInTheDocument();
  });

  it("shows the preferred transport when Autopilot does not require the bot", () => {
    render(<ChannelEconomicsSummary channel={{
      id: "channel-1", title: "Channel", preview: {
        financialSummary: {},
        bookingSchedule: {
          aiPosting: {
            autopilot: "ON", newAutopilotPostsRequireBot: false,
            scheduledTransports: { BOT: 1, MTPROTO: 0, UNKNOWN: 0 },
          },
        },
      },
    } as TelegramChannel} />);

    expect(screen.getByText("Content scheduled via Bot API")).toBeInTheDocument();
    expect(screen.getByText("MTProto preferred for new Autopilot posts")).toBeInTheDocument();
  });

  it("shows a channel without settings as Autopilot off with no new-post transport", () => {
    render(<ChannelEconomicsSummary channel={{
      id: "channel-1", title: "Channel", preview: {
        financialSummary: {},
        bookingSchedule: {
          aiPosting: {
            autopilot: "OFF", newAutopilotPostsRequireBot: false,
            scheduledTransports: { BOT: 0, MTPROTO: 0, UNKNOWN: 0 },
          },
        },
      },
    } as TelegramChannel} />);

    expect(screen.getByText("Autopilot off")).toBeInTheDocument();
    expect(screen.getByText("No content scheduled")).toBeInTheDocument();
    expect(screen.queryByText(/new Autopilot posts/)).not.toBeInTheDocument();
  });

  it("keeps the existing indicators for older Resources responses", () => {
    render(<ChannelEconomicsSummary channel={{ id: "channel-1", title: "Channel" } as TelegramChannel} />);
    expect(screen.getByLabelText("Drafts")).toBeInTheDocument();
    expect(screen.queryByText(/Autopilot/)).not.toBeInTheDocument();
  });

  it("shows independent subscriber and view trends and expands channel dynamics", async () => {
    render(
      <ChannelEconomicsSummary
        channel={
          {
            id: "channel-1",
            title: "Mentor",
            photoUrl: "https://cdn.test/mentor.jpg",
            preview: {
              audience: { subscribersCount: 1_100 },
              audienceTrend,
              financialSummary: {},
            },
          } as never
        }
      />,
    );

    const trendButton = screen.getByRole("button", {
      name: "Open 30-day channel dynamics",
    });
    expect(trendButton).toHaveTextContent(
      "Subs · 30d+100 (+10.0%)·24h views-10.0%",
    );
    expect(trendButton.parentElement).toHaveClass("mt-2");
    expect(trendButton.parentElement).not.toContainElement(
      screen.getByLabelText("Drafts"),
    );

    await userEvent.click(trendButton);

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Mentor · channel dynamics")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Mentor" })).toHaveAttribute(
      "src",
      "https://cdn.test/mentor.jpg",
    );
    expect(await screen.findByText("Last 7 days")).toBeInTheDocument();
  });

  it("does not render a weekly trend in the monthly channel-card slot", () => {
    render(
      <ChannelEconomicsSummary
        channel={
          {
            id: "channel-1",
            title: "Mentor",
            preview: {
              audienceTrend: { ...audienceTrend, periodDays: 7 },
              financialSummary: {},
            },
          } as never
        }
      />,
    );

    expect(
      screen.queryByRole("button", { name: /channel dynamics/i }),
    ).not.toBeInTheDocument();
  });

  it("does not show a trend control until comparable history exists", () => {
    render(
      <ChannelEconomicsSummary
        channel={
          {
            id: "channel-new",
            title: "New channel",
            preview: {
              audience: { subscribersCount: 10 },
              audienceTrend: null,
              financialSummary: {},
            },
          } as never
        }
      />,
    );

    expect(
      screen.queryByRole("button", { name: /channel dynamics/ }),
    ).not.toBeInTheDocument();
  });

  it("shows combined spend with a detailed tooltip and format prices", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-08-23T10:00:00"));
    const { container } = render(
      <ChannelEconomicsSummary
        channel={
          {
            id: "channel-1",
            title: "Mentor",
            currentSubscribersCount: 7_719,
            adBaseCpm: 300,
            adBaseCurrency: "UAH",
            preview: {
              audience: {
                subscribersCount: 7_719,
                activeSubscribersEstimate: 500,
                viewRate: 7.3,
              },
              audienceTrend,
              financialSummary: {
                currency: "UAH",
                totalAttributedSubscribers: 80,
                totalPendingSubscribers: 2_281,
                avgCpa: 56.25,
                paidActiveSubscribersEstimate: 60,
                activeCpa: 75,
                assetEconomics: {
                  currency: "UAH",
                  purchasePrice: 25_000,
                  adSpend: 4_500,
                  revenue: 8_000,
                  invested: 29_500,
                  remainingToBreakEven: 21_500,
                  paybackPercent: 27.1,
                  adsSold: 1,
                  estimatedAdPrice: 1_695,
                  estimatedAdsRemaining: 13,
                  conversionUnavailable: false,
                  formatPricing: {
                    currency: "UAH",
                    cpm: 300,
                    h24: {
                      expectedViews: 124,
                      estimatedPrice: 37.2,
                      postsSampleCount: 3,
                      dataQuality: "READY",
                    },
                    h48: {
                      expectedViews: 168,
                      estimatedPrice: 50.4,
                      postsSampleCount: 3,
                      dataQuality: "READY",
                    },
                    h72: {
                      expectedViews: 178,
                      estimatedPrice: 53.4,
                      postsSampleCount: 3,
                      dataQuality: "READY",
                    },
                    permanent: {
                      expectedViews: 244,
                      estimatedPrice: 73.2,
                      postsSampleCount: 3,
                      dataQuality: "READY",
                    },
                  },
                },
              },
              bookingSchedule: {
                futureScheduledTotal: 4,
                draftTotal: 7,
                pendingJoinRequests: 302,
                lastScheduledAt: "2026-08-30T12:00:00.000Z",
              },
            },
          } as never
        }
      />,
    );
    vi.useRealTimers();

    expect(screen.getByText("29.5Kгрн")).toBeInTheDocument();
    expect(screen.queryByText("21.500грн remaining")).not.toBeInTheDocument();
    expect(screen.queryByText("Channel economics")).not.toBeInTheDocument();
    expect(screen.getByText("8.000грн")).toBeInTheDocument();
    expect(screen.queryByText("1.695грн")).not.toBeInTheDocument();
    expect(screen.getByText("1/24")).toBeInTheDocument();
    expect(screen.queryByText("1/72")).not.toBeInTheDocument();
    expect(screen.getByText("124 views")).toBeInTheDocument();
    expect(screen.getByText("37.2грн")).toBeInTheDocument();
    expect(screen.getByText("37.2грн")).toHaveClass("text-white");
    expect(screen.getByText("No delete")).toBeInTheDocument();
    expect(screen.getByText("244 views")).toBeInTheDocument();
    expect(screen.getByText("73.2грн")).toBeInTheDocument();
    expect(screen.getByText("3грн")).toBeInTheDocument();
    expect(screen.getByText("59грн")).toBeInTheDocument();
    expect(screen.getByText("Sub")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByText("Sub").parentElement).toHaveClass("flex");
    expect(screen.getByText("Sub").parentElement).not.toHaveClass(
      "inline-flex",
    );
    expect(screen.getByText("Spend").closest("div")?.parentElement).toHaveClass(
      "sm:justify-between",
    );
    expect(container.querySelector(".lucide-circle-minus")).toBeNull();
    expect(screen.queryByText("Audience")).not.toBeInTheDocument();
    expect(screen.getByText("CPM 300грн")).toBeInTheDocument();
    expect(screen.getByText("Aug 30")).toHaveClass("text-amber-300");
    expect(
      screen.getByLabelText("Content planned through"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Drafts")).toBeInTheDocument();
    expect(screen.getByText("7")).toBeInTheDocument();
    expect(
      screen.queryByText("Booked to Aug 30 · write from Aug 31"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("pending")).not.toBeInTheDocument();
    expect(container.querySelector(".lucide-badge-dollar-sign")).toBeNull();
    expect(screen.getByText("13").tagName).toBe("STRONG");
    expect(screen.getByText("ads left")).toBeInTheDocument();
    expect(screen.getByText("ads left").parentElement).toHaveClass(
      "whitespace-nowrap",
    );
    const trendButton = screen.getByRole("button", {
      name: "Open 30-day channel dynamics",
    });
    expect(trendButton.parentElement).toHaveClass("mt-2");
    expect(trendButton.parentElement).not.toContainElement(
      screen.getByText("ads left"),
    );
    expect(
      trendButton.compareDocumentPosition(screen.getByText("Payback")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await userEvent.hover(
      screen.getByRole("button", { name: "Show spend breakdown" }),
    );
    expect(await screen.findByText("Bought for")).toBeInTheDocument();
    expect(screen.getByText("25.000грн")).toBeInTheDocument();
    expect(screen.getByText("Ad spend")).toBeInTheDocument();
    expect(screen.getByText("4.500грн")).toBeInTheDocument();
  });

  it("chooses the currency of all economics inside the first money field", async () => {
    render(
      <ChannelEconomicsEditor
        channel={
          {
            id: "channel-1",
            title: "Mentor",
            adBaseCurrency: "USD",
            preview: { financialSummary: {} },
          } as never
        }
        currencySettings={
          {
            primaryCurrency: "USD",
            supportedCurrencies: ["USD", "UAH"],
          } as never
        }
        onClose={vi.fn()}
      />,
    );

    expect(screen.queryByText("Currency")).toBeNull();
    const currency = screen.getByRole("button", { name: "Currency: USD" });
    expect(screen.getByText("External CPM").parentElement).toContainElement(currency);
    await userEvent.click(currency);
    await userEvent.click(screen.getByRole("button", { name: /грн/ }));
    expect(currency).toHaveTextContent("грн");
    expect(screen.getByText("Internal CPM").parentElement).toHaveTextContent("грн");
  });

  it("shows the channel currency in every money field and keeps typed values", () => {
    const onDraftChange = vi.fn();
    render(
      <ChannelEconomicsEditor
        channel={
          {
            id: "channel-1",
            title: "Mentor",
            adBaseCurrency: "UAH",
            preview: { financialSummary: {} },
          } as never
        }
        onClose={vi.fn()}
        onDraftChange={onDraftChange}
      />,
    );

    for (const [label, key] of [
      ["External CPM", "adBaseCpm"],
      ["Internal CPM", "internalCpm"],
      ["Good — CPA up to", "targetCpa"],
      ["Normal — CPA up to", "stopCpaFrom"],
    ]) {
      const input = screen.getByText(label).parentElement!.querySelector("input")!;
      expect(input.nextElementSibling?.textContent).toContain("грн");
      fireEvent.change(input, { target: { value: "12.5" } });
      expect(onDraftChange).toHaveBeenLastCalledWith({ [key]: "12.5" });
    }
  });

  it("loads placement formats only inside economics and exposes compact management actions", async () => {
    editorMocks.useQuery.mockReturnValueOnce({
      data: {
        products: [
          {
            id: "standard",
            name: "1/24",
            topDurationMinutes: 60,
            feedDurationHours: 24,
            deleteAfterHours: 24,
            isPermanent: false,
            isActive: true,
            position: 0,
          },
          {
            id: "custom",
            name: "Weekend",
            topDurationMinutes: 120,
            feedDurationHours: 48,
            deleteAfterHours: 48,
            isPermanent: false,
            isActive: false,
            position: 1,
          },
        ],
      },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    } as never);

    render(
      <ChannelEconomicsEditor
        channel={
          {
            id: "channel-1",
            title: "Mentor",
            preview: { financialSummary: {} },
          } as never
        }
        onClose={vi.fn()}
      />,
    );

    expect(editorMocks.useQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: ["telegram-ad-sales", "channel-setup", "channel-1"],
      }),
    );
    expect(screen.getByText("Placement formats")).toBeInTheDocument();
    expect(screen.getByText("1/24")).toBeInTheDocument();
    expect(screen.getByText("Weekend")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete 1/24" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Delete Weekend" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit Weekend" })).toHaveClass("bg-blue-600");
    expect(screen.getByRole("button", { name: "Delete Weekend" })).toHaveClass("border-red-700", "text-red-300");

    await userEvent.click(
      screen.getByRole("button", { name: "Enable Weekend" }),
    );
    expect(editorMocks.mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "toggle",
        product: expect.objectContaining({ id: "custom" }),
      }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Edit Weekend" }));
    expect(screen.getByDisplayValue("Weekend")).toBeInTheDocument();
    const topHours = screen.getByText("Hours first").parentElement!.querySelector("input")!;
    expect(topHours).toBeEnabled();
    expect(topHours).toHaveValue("2");
    fireEvent.change(screen.getByDisplayValue("Weekend"), { target: { value: "1/48" } });
    expect(topHours).toBeDisabled();
    expect(topHours).toHaveValue("1");
    await userEvent.click(screen.getByRole("button", { name: "New format" }));
    expect(screen.getByRole("button", { name: "Save format" })).toBeDisabled();
  });

  it("keeps operational channel counts when economics are empty", () => {
    const { container } = render(
      <ChannelEconomicsSummary
        channel={
          {
            id: "channel-1",
            title: "No activity",
            preview: {
              bookingSchedule: {
                futureScheduledTotal: 0,
                draftTotal: 2,
                pendingJoinRequests: 11,
                lastScheduledAt: null,
              },
              financialSummary: {
                assetEconomics: {
                  currency: "UAH",
                  purchasePrice: 0,
                  adSpend: 0.001,
                  revenue: 0,
                  estimatedAdPrice: null,
                  conversionUnavailable: false,
                },
              },
            },
          } as never
        }
      />,
    );

    expect(container).not.toBeEmptyDOMElement();
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(screen.getByLabelText("Drafts")).toBeInTheDocument();
    expect(screen.queryByText("11")).not.toBeInTheDocument();
    expect(screen.queryByText("pending")).not.toBeInTheDocument();
    expect(screen.queryByText("Spend")).not.toBeInTheDocument();
    expect(screen.queryByText("Not enough data")).not.toBeInTheDocument();
  });

  it("uses server-valued card economics and marks a native CPM with no rate", () => {
    render(<ChannelEconomicsSummary channel={{
      id: "channel", title: "Channel", adBaseCpm: 3, adBaseCurrency: "EUR",
      preview: {
        financialSummary: { assetEconomics: { currency: "UAH", invested: 1_000, revenue: 800 } },
        displayAssetEconomics: { currency: "USD", invested: 25, revenue: 20 },
        displayAdBaseCpm: { amount: "3", currency: "EUR", rateUnavailable: true },
      },
    } as TelegramChannel} />);

    expect(screen.getByText("20 USD")).toBeVisible();
    expect(screen.queryByText("800грн")).not.toBeInTheDocument();
    expect(screen.getByText(/3 €/)).toBeVisible();
    expect(screen.getByText("Exchange rate unavailable")).toBeVisible();
  });

  it("explains how many mature post samples are missing for a new channel", () => {
    render(
      <ChannelEconomicsSummary
        channel={
          {
            id: "new-channel",
            title: "New channel",
            adBaseCpm: 300,
            adBaseCurrency: "UAH",
            preview: {
              financialSummary: {
                assetEconomics: {
                  currency: "UAH",
                  invested: 0,
                  purchasePrice: 0,
                  adSpend: 0,
                  revenue: 0,
                  remainingToBreakEven: 0,
                  paybackPercent: 0,
                  adsSold: 0,
                  estimatedAdPrice: null,
                  estimatedAdsRemaining: null,
                  conversionUnavailable: false,
                  formatPricing: {
                    currency: "UAH",
                    cpm: 300,
                    h24: {
                      expectedViews: null,
                      estimatedPrice: null,
                      postsSampleCount: 1,
                      dataQuality: "NOT_ENOUGH_DATA",
                    },
                    h48: {
                      expectedViews: null,
                      estimatedPrice: null,
                      postsSampleCount: 0,
                      dataQuality: "NOT_ENOUGH_DATA",
                    },
                    h72: {
                      expectedViews: null,
                      estimatedPrice: null,
                      postsSampleCount: 0,
                      dataQuality: "NOT_ENOUGH_DATA",
                    },
                    permanent: {
                      expectedViews: null,
                      estimatedPrice: null,
                      postsSampleCount: 0,
                      dataQuality: "NOT_ENOUGH_DATA",
                    },
                  },
                },
              },
            },
          } as never
        }
      />,
    );

    expect(screen.getByText("1/3 mature posts")).toHaveAttribute(
      "title",
      "1/3 mature posts with metrics for this placement window",
    );
  });

  it("omits zero-value lines from the spend breakdown", async () => {
    render(
      <ChannelEconomicsSummary
        channel={
          {
            id: "channel-1",
            title: "Organic channel",
            preview: {
              financialSummary: {
                assetEconomics: {
                  currency: "UAH",
                  purchasePrice: 0,
                  adSpend: 11_400,
                  revenue: 0,
                  conversionUnavailable: false,
                },
              },
            },
          } as never
        }
      />,
    );

    await userEvent.hover(
      screen.getByRole("button", { name: "Show spend breakdown" }),
    );
    expect(await screen.findByText("Ad spend")).toBeInTheDocument();
    expect(screen.queryByText("Bought for")).not.toBeInTheDocument();
  });
});
