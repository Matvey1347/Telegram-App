import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PromoQuickSendModal } from "./promo-quick-send-modal";

const flowState = vi.hoisted(() => ({ sendStatus: "idle", error: null as string | null }));

vi.mock("@/hooks/use-telegram-system-bot-post-flow", () => ({
  useTelegramSystemBotPostFlow: () => ({ ...flowState, send: vi.fn() }),
}));
vi.mock("@/lib/api", () => ({
  promosApi: { get: vi.fn().mockResolvedValue({ id: "p1", title: "Promo", text: "Hello" }) },
  telegramSystemBotApi: {
    connection: vi.fn().mockResolvedValue({ connected: true, currentWorkspaceId: "w" }),
  },
}));

const promo = { id: "p1", title: "Promo", text: "Hello", iconPresentation: null } as never;

function renderModal(onClose = vi.fn()) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PromoQuickSendModal promo={promo} draft onClose={onClose} />
    </QueryClientProvider>,
  );
  return onClose;
}

describe("PromoQuickSendModal", () => {
  beforeEach(() => {
    flowState.sendStatus = "idle";
    flowState.error = null;
  });

  it("shows the body loader with a disabled send button and no Sending label while sending", () => {
    flowState.sendStatus = "working";
    renderModal();
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: "Send to bot" })).toBeDisabled();
    expect(screen.queryByText(/Sending/)).not.toBeInTheDocument();
  });

  it("closes the window after a successful send", () => {
    flowState.sendStatus = "done";
    expect(renderModal()).toHaveBeenCalledOnce();
  });

  it("stays open with no loader after a failed send", () => {
    flowState.error = "Could not send";
    const onClose = renderModal();
    expect(screen.getByText("Could not send")).toBeVisible();
    expect(screen.getByRole("dialog")).not.toHaveAttribute("aria-busy");
    expect(onClose).not.toHaveBeenCalled();
  });
});
