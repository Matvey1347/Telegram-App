import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { BackgroundModalMount, BackgroundModalProvider } from "@/providers/background-modal-provider";
import { PromotionCreateWindow } from "./promotion-create-window";

const ok = vi.hoisted(() => () => vi.fn().mockResolvedValue([]));
vi.mock("@/lib/api", () => ({ telegramChannelsApi: { select: ok() }, telegramChannelNetworksApi: { listOptions: ok() } }));
vi.mock("@/lib/features/growth/cross-promotion-plans-api", () => ({ crossPromotionPlanKeys: { combined: ["plans"] }, crossPromotionPlansApi: {} }));
vi.mock("./use-cross-promotion-schedule-job", () => ({ useCrossPromotionScheduleJob: () => vi.fn(), useCrossPromotionRescheduleJob: () => vi.fn() }));
vi.mock("@/providers/i18n-provider", () => ({ useOptionalI18n: () => null }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/hooks/use-modal-action", () => ({ useModalAction: () => ({ pending: false, run: vi.fn() }) }));
vi.mock("./cross-promotion-plan-modal", () => ({
  CrossPromotionPlanModal: ({ open }: { open: boolean }) => open ? <input aria-label="Partner" /> : null,
}));

/** The promotions page keeps its own window mounted, closed, and renders again, e.g. when the list is refreshed. */
function PromotionsPage() {
  const [renders, setRenders] = useState(0);
  return <>
    <button type="button" onClick={() => setRenders(renders + 1)}>Refresh list</button>
    <BackgroundModalMount id="vp::DIRECT_MUTUAL" open={false} onClose={() => undefined}><span /></BackgroundModalMount>
  </>;
}

describe("«Взаимопиар» over the promotions page", () => {
  it("keeps what was typed when the page under it renders its closed window again", () => {
    localStorage.clear();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <BackgroundModalProvider>
          <PromotionsPage />
          <PromotionCreateWindow slot={null} onClose={vi.fn()} />
        </BackgroundModalProvider>
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Partner" }), { target: { value: "@partner" } });
    fireEvent.click(screen.getByRole("button", { name: "Refresh list" }));
    expect(screen.getByRole("textbox", { name: "Partner" })).toHaveValue("@partner");
  });
});
