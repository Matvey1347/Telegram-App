import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Promo } from "@/lib/api";
import { PromoPreviewModal } from "./promo-preview-modal";
import { PromoQuickSendModal } from "./promo-quick-send-modal";

vi.mock("@/components/features/telegram/telegram/telegram-post-preview", () => ({
  TelegramPostPreview: () => <div>Telegram preview</div>,
}));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({
    startOperation: () => ({ succeed: vi.fn(), fail: vi.fn() }),
  }),
}));

const promo = {
  id: "promo-1",
  title: "Aligned promo",
  text: "Text",
  status: "draft",
  iconPresentation: { type: "unicode", value: "🔥", name: "fire" },
} as unknown as Promo;

function renderWithClient(node: React.ReactNode) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {node}
    </QueryClientProvider>,
  );
}

describe("promo icon and title alignment", () => {
  it("keeps the icon and the title on one vertical center in the send modal", () => {
    renderWithClient(<PromoQuickSendModal draft promo={promo} onClose={vi.fn()} />);
    const row = screen.getByText("Aligned promo").parentElement;
    expect(row).toHaveClass("items-center");
    expect(row?.querySelector("span.shrink-0")).not.toHaveClass("mt-0.5");
  });

  it("starts the icon and the title on one line in the preview modal", () => {
    renderWithClient(<PromoPreviewModal promo={promo} onClose={vi.fn()} />);
    const title = document.querySelector("h3.truncate") as HTMLElement;
    expect(title).toHaveTextContent("Aligned promo");
    expect(title.parentElement?.parentElement).toHaveClass("items-start");
    expect(title).toHaveClass("leading-7");
  });
});
