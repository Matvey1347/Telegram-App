import { expect, it } from "vitest";
import { emptyCrossPromotionPost } from "../../cross-promotion-plan-draft";
import { splitPendingExits } from "./pending-exits";

it("keeps explicit later exits out of the scheduled publications, preserving each channel's slot", () => {
  const ready = { id: "second", post: { ...emptyCrossPromotionPost(), text: "Ready" }, placements: [{ telegramChannelId: "a", scheduledAt: "2030-01-11T10:00:00Z" }] };
  const waiting = { id: "third", post: emptyCrossPromotionPost(), answer: { source: "later" as const, laterChosen: true as const }, placements: [
    { telegramChannelId: "a", scheduledAt: "2030-01-12T10:00:00Z", telegramAdProductId: "format-a" },
    { telegramChannelId: "b", scheduledAt: "2030-01-12T11:00:00Z", telegramAdProductId: "format-b" },
  ] };
  expect(splitPendingExits([waiting, ready])).toEqual({
    ready: [ready], pending: [{ clientId: "third", side: "MINE", placements: waiting.placements }],
  });
  const ambiguous = { ...waiting, answer: { source: "later" as const } };
  expect(splitPendingExits([ambiguous, ready])).toEqual({ ready: [ambiguous, ready], pending: [] });
});
