import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CrossPromotionPlan } from "@telegram-system/shared";
import { crossPromotionPlansApi } from "@/lib/features/growth/cross-promotion-plans-api";
import { CrossPromotionPublicationTimeMoveModal } from "./cross-promotion-publication-time-move-modal";

const from = vi.hoisted(() => new Date(Date.now() + 5 * 3_600_000).toISOString());
vi.mock("./cross-promotion-publication-time-move", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./cross-promotion-publication-time-move")>()),
  movablePublications: () => [{ id: "pub-1", from }],
  publicationMoveTargetError: () => null,
  localTimeExists: () => true,
}));

function renderModal(onClose = vi.fn()) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CrossPromotionPublicationTimeMoveModal plan={{ id: "plan-1" } as CrossPromotionPlan} onClose={onClose} />
    </QueryClientProvider>,
  );
  return onClose;
}

describe("CrossPromotionPublicationTimeMoveModal", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  async function fillAndMove() {
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText("HH:MM"), "1200");
    await user.click(screen.getByRole("button", { name: "Move" }));
  }

  it("shows the loader and disables the footer while moving, then closes", async () => {
    let finish: (value: { channels: [] }) => void = () => undefined;
    vi.spyOn(crossPromotionPlansApi, "movePublicationTimes").mockReturnValue(new Promise((resolve) => { finish = resolve as never; }));
    const onClose = renderModal();
    await fillAndMove();
    await waitFor(() => expect(document.querySelector("[data-modal-loader]")).not.toBeNull());
    expect(screen.getByRole("button", { name: "Close" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move" })).toBeDisabled();
    expect(screen.queryByText("Moving…")).toBeNull();
    finish({ channels: [] });
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it("stays open with the entered time and no loader when the move fails", async () => {
    vi.spyOn(crossPromotionPlansApi, "movePublicationTimes").mockRejectedValue(new Error("boom"));
    const onClose = renderModal();
    await fillAndMove();
    await waitFor(() => expect(screen.getByRole("alert")).toBeVisible());
    expect(document.querySelector("[data-modal-loader]")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText("HH:MM")).toHaveValue("12:00");
  });
});
