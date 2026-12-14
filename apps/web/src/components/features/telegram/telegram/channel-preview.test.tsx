import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "@/providers/i18n-provider";
import { ChannelPreview } from "./channel-preview";

describe("ChannelPreview", () => {
  it.each([
    [null, "Нет данных"],
    [0, "0"],
  ] as const)("shows request count %s as %s", (pendingJoinRequests, label) => {
    render(
      <I18nProvider initialLocale="ru">
        <ChannelPreview
          channel={{
            title: "Channel",
            preview: { bookingSchedule: { pendingJoinRequests } },
          }}
        />
      </I18nProvider>,
    );

    expect(screen.getByLabelText("Pending join requests").parentElement)
      .toHaveTextContent(new RegExp(`^${label}$`));
  });

  it("shows the view and reaction rates beside the subscriber count", () => {
    render(
      <ChannelPreview
        channel={{
          title: "Psychology",
          currentSubscribersCount: 11_695,
          preview: {
            audience: { viewRate: 6.5, reactionRate: 2.4 },
            bookingSchedule: { pendingJoinRequests: 302 },
          },
        }}
        status={<span>Bot connected</span>}
      />,
    );

    expect(screen.getByText("11 695")).toBeInTheDocument();
    expect(screen.getByLabelText("Subscribers")).toBeInTheDocument();
    expect(screen.getAllByText("/")).toHaveLength(2);
    expect(screen.getByText("6.5%")).toBeInTheDocument();
    expect(screen.getByLabelText("Reaction rate")).toBeInTheDocument();
    expect(screen.getByText("2.4%")).toBeInTheDocument();
    expect(screen.getByLabelText("Pending join requests")).toBeInTheDocument();
    expect(screen.getByText("302")).toBeInTheDocument();
    expect(screen.queryByText("pending")).not.toBeInTheDocument();
    const requestRow = screen.getByLabelText("Pending join requests")
      .parentElement?.parentElement;
    expect(screen.getByText("Bot connected").parentElement).toBe(requestRow);
    expect(screen.getByLabelText("Subscribers").parentElement).not.toBe(
      screen.getByLabelText("Pending join requests").parentElement,
    );
  });

  it("does not show a zero view rate when audience data is missing", () => {
    render(
      <ChannelPreview
        channel={{
          title: "New channel",
          currentSubscribersCount: 120,
          preview: { bookingSchedule: { pendingJoinRequests: 0 } },
        }}
      />,
    );

    expect(screen.queryByText("0.0%")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Reaction rate")).not.toBeInTheDocument();
    expect(screen.queryByText("pending")).not.toBeInTheDocument();
  });
});
