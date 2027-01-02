import { fireEvent, render, screen } from "@testing-library/react";
import type { AgentReportGroupView } from "@telegram-system/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AgentReportGroup } from "./agent-report-group";

const team = { chatId: "-1001", title: "Team" };
const choose = vi.fn();
const show = (patch: Partial<AgentReportGroupView>) =>
  render(
    <AgentReportGroup
      group={{ connected: team, state: "OFF", failedAt: null, ...patch }}
      busy={false}
      onChoose={choose}
    />,
  );

describe("where agents write", () => {
  beforeEach(() => choose.mockClear());

  const pick = (name: string) => {
    fireEvent.click(screen.getByLabelText("Where agents write"));
    fireEvent.click(screen.getByRole("option", { name }));
  };

  it("chooses the connected group and warns who will read the reports", () => {
    show({});
    expect(screen.getByText(/Everyone in the group/)).toBeVisible();
    pick("Group: Team");
    expect(choose).toHaveBeenCalledWith("-1001");
  });

  it("returns to the usual delivery", () => {
    show({ state: "ON" });
    pick("As before: bot and notification settings");
    expect(choose).toHaveBeenCalledWith(null);
  });

  it("leads to the settings when no group is connected", () => {
    show({ connected: null });
    expect(screen.getByRole("link")).toHaveAttribute("href", expect.stringContaining("/settings/notifications"));
    expect(screen.queryByLabelText("Where agents write")).toBeNull();
  });

  it("says when the group did not take a message or was replaced", () => {
    const { unmount } = show({ state: "ON", failedAt: "2027-01-02T08:00:00.000Z" });
    expect(screen.getByRole("alert")).toHaveTextContent("Could not write to the group");
    unmount();
    show({ state: "CHANGED" });
    expect(screen.getByRole("alert")).toHaveTextContent("Another group is connected now");
  });
});
