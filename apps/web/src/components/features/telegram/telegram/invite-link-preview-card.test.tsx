import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { InviteLinkPreviewCard } from "./invite-link-preview-card";

it("shows event counts without a prior owner snapshot as unconfirmed", () => {
  render(
    <InviteLinkPreviewCard
      showHistoryPreview={false}
      link={{
        id: "l",
        telegramChannelId: "c",
        name: "Test",
        url: "https://t.me/+test",
        joinedCount: 2,
        requestedCount: 3,
        isRevoked: false,
        joinedObserved: false,
        requestedObserved: false,
      }}
    />,
  );
  expect(screen.getByText("2")).toBeVisible();
  expect(screen.getByText("3")).toBeVisible();
  expect(screen.getByText("pending requests (unconfirmed)")).toBeVisible();
});
