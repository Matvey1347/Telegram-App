import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { WorkspaceCreative } from "@telegram-system/shared";
import { creativeLabels } from "./creative-labels";
import { CreativeCard } from "./creative-card";

const entry = (performanceVerdict?: WorkspaceCreative["performanceVerdict"]): WorkspaceCreative => ({
  id: "c1", title: "Digest", section: "attempt", target: "channel", text: "Text",
  sourceUrl: null, attachment: null, comments: [], performanceVerdict,
});

function show(e: WorkspaceCreative) {
  render(<CreativeCard entry={e} workspaceId="w" labels={creativeLabels("ru")} onComment={vi.fn()} onDelete={vi.fn()} />);
}

describe("creative card verdict", () => {
  it("shows the verdict badge from campaign performance", () => {
    show(entry("good"));
    expect(screen.getByText("Creative: good")).toBeTruthy();
  });
  it("shows not enough data for a creative without campaigns", () => {
    show(entry("insufficient_data"));
    expect(screen.getByText("Creative: not enough data")).toBeTruthy();
  });
  it("shows no badge when the API gave no verdict (detail view)", () => {
    show(entry(undefined));
    expect(screen.queryByText(/Creative:/)).toBeNull();
  });
  it("names the funnel bottleneck step", () => {
    show({ ...entry("bad"), performanceBottleneck: { bottleneck: "views_to_requests", status: "bottleneck" } });
    expect(screen.getByText("Bottleneck: views → requests")).toBeTruthy();
  });
  it("shows no bottleneck line when none is found", () => {
    show({ ...entry("good"), performanceBottleneck: { bottleneck: null, status: "ok" } });
    expect(screen.queryByText(/Bottleneck:/)).toBeNull();
  });
});
