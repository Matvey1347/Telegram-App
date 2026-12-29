import type { CrossPromotionPlan } from "@telegram-system/shared";
import { screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { renderWithI18n } from "@/test/render-with-i18n";
import { CrossPromotionResultSummary } from "./cross-promotion-result-summary";

it("counts a shared invite link once in the promotion total", () => {
  const plan = { placementPostIds: [], publisherResults: [], targetResults: [
    { inviteLinkId: "same", joinedCount: 7, requestedCount: 2 },
    { inviteLinkId: "same", joinedCount: 7, requestedCount: 2 },
    { inviteLinkId: "other", joinedCount: 3, requestedCount: 1 },
  ] } as unknown as CrossPromotionPlan;
  renderWithI18n(<CrossPromotionResultSummary plan={plan} />);
  expect(within(screen.getByLabelText("Mutual-promotion result")).getByText("+13")).toBeVisible();
});
