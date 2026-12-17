import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { CrossPromotionPlanModal } from "./cross-promotion-plan-modal";

const botFlow = vi.hoisted(() => ({
  sendStatus: "idle" as "idle" | "working" | "done",
  importStatus: "idle",
  terminalStatus: null,
  error: "",
  send: vi.fn(),
  startImport: vi.fn(),
  reset: vi.fn(),
}));

vi.mock("@/hooks/use-telegram-system-bot-post-flow", () => ({
  useTelegramSystemBotPostFlow: () => botFlow,
}));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast: vi.fn() }),
}));

function renderPlan() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { enabled: false } } })}>
      <CrossPromotionPlanModal
        open
        kind="DIRECT_MUTUAL"
        initial={null}
        channels={[]}
        networks={[]}
        loading={false}
        saving={false}
        onBack={vi.fn()}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
        onSaveDraft={vi.fn()}
      />
    </QueryClientProvider>,
  );
}

it("blocks the whole plan window while a Send to bot request is working", async () => {
  botFlow.sendStatus = "working";
  renderPlan();
  await screen.findByRole("heading", { name: "Promotion details" });
  await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).not.toBeNull());
  expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
});

it("keeps the plan window interactive when no bot request is running", async () => {
  botFlow.sendStatus = "idle";
  renderPlan();
  await screen.findByRole("heading", { name: "Promotion details" });
  expect(document.querySelector('[aria-busy="true"]')).toBeNull();
});
