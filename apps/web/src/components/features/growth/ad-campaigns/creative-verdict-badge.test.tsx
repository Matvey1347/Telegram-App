import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CreativeVerdictBadge } from "./creative-verdict-badge";

describe("CreativeVerdictBadge", () => {
  it("labels good, bad and missing verdicts", () => {
    const { rerender } = render(<CreativeVerdictBadge verdict="good" />);
    expect(screen.getByText("Creative: good")).toBeTruthy();
    rerender(<CreativeVerdictBadge verdict="bad" />);
    expect(screen.getByText("Creative: bad")).toBeTruthy();
    rerender(<CreativeVerdictBadge verdict={null} />);
    expect(screen.getByText("Creative: not enough data")).toBeTruthy();
  });
});
