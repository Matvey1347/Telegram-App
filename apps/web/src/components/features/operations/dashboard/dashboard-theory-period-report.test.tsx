import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { DashboardPostcardEvidence } from "@telegram-system/shared";
import { TheoryPeriodReport } from "./dashboard-theory-period-report";

type Report = NonNullable<DashboardPostcardEvidence["periodReport"]>;
const report: Report = {
  views: 1000,
  leads: 10,
  left: 3,
  cost: 420,
  currency: "UAH",
  viewsEstimated: true,
  viewsEstimateHours: 7,
  viewsReason: "snapshot_before_boundary",
  leadsReason: null,
  leftReason: null,
  costReason: null,
  costPerLead: 42,
  costPerView: 0.00042,
  costPerThousandViews: 0.42,
};

describe("theory period report", () => {
  it("shows the postcard balance without prices while other reports keep them", () => {
    const postcard: Report = {
      ...report,
      postcardResult: {
        pending: 91, knownLinks: 1, totalLinks: 1, departures: 125, difference: null, admitted: 0,
        preliminary: true, complete: false, periodComplete: false, coverageComplete: true, availableFrom: "2026-12-12", through: "2026-12-25",
        observedDays: 14, expectedDays: 14, observedFrom: null, observedTo: null,
        promotions: [{ id: "p", date: "2026-12-12", pending: 23 }],
      },
    };
    const { rerender } = render(<TheoryPeriodReport from="2026-12-12" endedOn={null} report={postcard} ru />);
    expect(screen.getByText(/не больше 91 человека против 125 отписок/)).toBeInTheDocument();
    expect(screen.getByText("Впущено по ссылкам")).toBeInTheDocument();
    expect(screen.queryByText("Потрачено")).not.toBeInTheDocument();
    expect(screen.queryByText("Цена заявки")).not.toBeInTheDocument();
    rerender(<TheoryPeriodReport from="2026-12-12" endedOn={null} report={{ ...postcard, postcardResult: { ...postcard.postcardResult!, pending: 90, admitted: 1 } }} ru />);
    expect(screen.getByText(/Впущено 1.*не больше 91 человека против 125 отписок/)).toBeInTheDocument();
    rerender(<TheoryPeriodReport from="2026-12-12" endedOn={null} report={{ ...postcard, postcardResult: { ...postcard.postcardResult!, pending: 92 } }} ru />);
    expect(screen.getByText(/не больше 92 человек против 125 отписок/)).toBeInTheDocument();
    rerender(<TheoryPeriodReport from="2026-12-12" endedOn={null} report={report} ru />);
    expect(screen.getByText("Потрачено")).toBeInTheDocument();
    expect(screen.getByText("Цена заявки")).toBeInTheDocument();
  });
  it("shows the ongoing period, VP metrics, prices and estimate reason", () => {
    render(
      <TheoryPeriodReport
        from="2026-12-12"
        endedOn={null}
        report={report}
        ru
      />,
    );
    expect(screen.getByText("с 12.12.2026 по сегодня")).toBeInTheDocument();
    const region = screen.getByRole("region", { name: "Итоги ВП" });
    expect(region.querySelector(".grid")).toHaveClass("grid-cols-2");
    expect(within(region).getByText("Просмотры")).toBeInTheDocument();
    expect(within(region).getByText(/^1\s?000$/)).toBeInTheDocument();
    expect(within(region).getByText("Заявки")).toBeInTheDocument();
    expect(within(region).getByText("10")).toBeInTheDocument();
    expect(within(region).getByText("Отписались с ВП")).toBeInTheDocument();
    expect(within(region).getByText("3")).toBeInTheDocument();
    expect(within(region).getByText("Потрачено")).toBeInTheDocument();
    expect(
      within(region).getByText(/снимок за 7 ч до границы/i),
    ).toBeInTheDocument();
    expect(within(region).getByText("Цена заявки")).toBeInTheDocument();
    expect(
      within(region).getByText("Цена за 1000 просмотров"),
    ).toBeInTheDocument();
    expect(within(region).getByText(/0[.,]00042/)).toBeInTheDocument();
  });
  it("explains missing data in English for a completed period", () => {
    const missing: Report = {
      ...report,
      views: null,
      leads: null,
      left: null,
      cost: null,
      viewsEstimated: false,
      viewsEstimateHours: null,
      viewsReason: "missing_snapshots",
      leadsReason: "no_observation",
      leftReason: "no_observation",
      costReason: "no_access",
      costPerLead: null,
      costPerView: null,
      costPerThousandViews: null,
    };
    render(
      <TheoryPeriodReport
        from="2026-12-12"
        endedOn="2026-12-20"
        report={missing}
        ru={false}
      />,
    );
    expect(
      screen.getByText("from 12/12/2026 to 20/12/2026"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/No data: snapshots are missing/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/No data: finance access is unavailable/i),
    ).toBeInTheDocument();
  });
  it("explains when the report itself is unavailable", () => {
    render(<TheoryPeriodReport from="2026-12-12" endedOn={null} ru={false} />);
    expect(
      screen.getAllByText(
        /No data: analytics access is unavailable or data has not been collected/i,
      ),
    ).toHaveLength(4);
  });
});
