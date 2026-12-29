import { fireEvent, render, screen, within } from "@testing-library/react";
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
  it("shows the postcard network, requests and missing VPs without prices", () => {
    const postcard: Report = {
      ...report,
      postcardResult: {
        startedOn: "2026-12-12", waiting: 91, beforeStart: 33, missingPromotions: 0,
        channels: [
          { id: "a", title: "Канал A", startCount: 2726, startDate: "2026-12-12", currentCount: 2681 },
          { id: "b", title: "Канал B", startCount: 8602, startDate: "2026-12-11", currentCount: 8517 },
        ],
      },
    };
    const { rerender } = render(<TheoryPeriodReport from="2026-12-12" endedOn={null} report={postcard} ru />);
    expect(screen.getByText("Листівки")).toBeInTheDocument();
    expect(screen.getByText("Канал A")).toBeInTheDocument();
    expect(screen.getByText(/2\s?726 → 2\s?681/)).toBeInTheDocument();
    expect(screen.getByText("11 дек → сейчас")).toBeInTheDocument();
    expect(screen.getByText("Сейчас ждут заявок по ссылкам ВП")).toBeInTheDocument();
    expect(screen.getByText("91")).toBeInTheDocument();
    expect(screen.getByText("до 12 дек уже ждали 33")).toBeInTheDocument();
    expect(screen.getByText("ВП, по которым пока нет данных")).toBeInTheDocument();
    expect(screen.queryByText("Потрачено")).not.toBeInTheDocument();
    expect(screen.queryByText("Отписались")).not.toBeInTheDocument();
    rerender(<TheoryPeriodReport from="2026-12-12" endedOn={null} report={{ ...postcard, postcardResult: { ...postcard.postcardResult!, beforeStart: null } }} ru />);
    expect(screen.queryByText(/уже ждали/)).not.toBeInTheDocument();
    rerender(<TheoryPeriodReport from="2026-12-12" endedOn={null} report={report} ru />);
    expect(screen.getByText("Потрачено")).toBeInTheDocument();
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
  it("keeps spending and prices closed until they are opened", () => {
    render(<TheoryPeriodReport from="2026-12-12" endedOn={null} report={report} ru />);
    for (const main of ["Просмотры", "Заявки", "Отписались с ВП"]) expect(screen.getByText(main)).toBeVisible();
    for (const rest of ["Потрачено", "Цена заявки", "Цена просмотра"]) expect(screen.getByText(rest)).not.toBeVisible();
    fireEvent.click(screen.getByText("Расходы и цены"));
    expect(screen.getByText("Потрачено")).toBeVisible();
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
