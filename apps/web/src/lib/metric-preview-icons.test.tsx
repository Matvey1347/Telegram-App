import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MetricPreviewLabel, resolveMetricPreviewIcon } from "./metric-preview-icons";

describe("MetricPreviewLabel", () => {
  it.each(["Spend", "Ad spend", "Expenses", "Cost"])(
    "uses the red expense indicator for %s",
    (label) => {
      const { container, unmount } = render(
        <MetricPreviewLabel label={label} />,
      );

      expect(screen.getByText(label)).toBeInTheDocument();
      expect(container.querySelector(".lucide-circle-minus")).toHaveClass(
        "text-rose-400",
      );
      unmount();
    },
  );

  // The icon is chosen by the label, so a translated label must keep it.
  it.each([
    ["Ad spend", "Расход на рекламу"],
    ["Avg adjusted views", "Средние просмотры с поправкой"],
    ["Active subscribers", "Активные подписчики"],
    ["Total pending requests", "Всего заявок в ожидании"],
    ["Own reactions per post", "Свои реакции на пост"],
    ["Avg CPA", "Средний CPA"],
  ])("gives «%s» and its translation the same icon", (label, translated) => {
    const icon = resolveMetricPreviewIcon({ label })?.icon;
    expect(icon).toBeDefined();
    expect(resolveMetricPreviewIcon({ label: translated })?.icon).toBe(icon);
  });
});
