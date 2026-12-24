import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { MutualPromotionFolderParticipantStats } from "@telegram-system/shared";
import { MutualPromotionParticipantAttribution } from "./mutual-promotion-participant-attribution";

const base = {
  acquiredCount: 12,
  // Pending-only window delta; applications (pending + approved) are funnel.requests.
  requestedCount: 2,
  retainedCount: 4,
  subscriberPrice: null,
  requestPrice: null,
  currency: null,
  funnel: { requests: 5, requestsToSubscribers: 0.8 },
} as unknown as MutualPromotionFolderParticipantStats;

describe("MutualPromotionParticipantAttribution funnel", () => {
  it("shows requests, retained subscribers and request→subscriber conversion", () => {
    render(<MutualPromotionParticipantAttribution role="PUBLISHER" stats={base} />);
    expect(screen.getByText("Requests").nextSibling?.textContent).toContain("5");
    expect(screen.getByText("Subscribers retained").nextSibling?.textContent).toContain("4");
    expect(screen.getByText(/80%/)).toBeTruthy();
  });

  it("shows dashes when data is missing", () => {
    const stats = { ...base, requestedCount: null, retainedCount: null, funnel: { requests: null, requestsToSubscribers: null } } as unknown as MutualPromotionFolderParticipantStats;
    render(<MutualPromotionParticipantAttribution role="PAID" stats={stats} />);
    expect(screen.getByText("Requests").nextSibling?.textContent).toBe("—");
    expect(screen.getByText("Subscribers retained").nextSibling?.textContent).toBe("—");
  });
});
