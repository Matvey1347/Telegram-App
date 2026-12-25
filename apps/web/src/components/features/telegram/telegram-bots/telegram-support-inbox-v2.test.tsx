import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { telegramSupportApi } from "@/lib/features/telegram/telegram-support-api";
import { TelegramSupportInbox } from "./telegram-support-inbox";

let locale = "ru";
vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => true }));
vi.mock("@/providers/i18n-provider", () => ({ useOptionalI18n: () => ({ locale }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderInbox(onProduct = vi.fn()) {
  vi.spyOn(telegramSupportApi, "list").mockResolvedValue({ items: [], nextCursor: null });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TelegramSupportInbox onProduct={onProduct} />
    </QueryClientProvider>,
  );
  return onProduct;
}

it("translates the inbox and shows one line instead of two empty panes", async () => {
  locale = "ru";
  renderInbox();
  expect(await screen.findByText("Открытых обращений нет.")).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Conversation" })).toBeNull();
  expect(screen.queryByText(/Выберите обращение/)).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Закрытые" }));
  expect(await screen.findByText("Закрытых обращений нет.")).toBeInTheDocument();
});

it("uses single chips with the current Nexeloq mark", async () => {
  locale = "en";
  const onProduct = renderInbox();
  const filter = screen.getByRole("group", { name: "Application" });
  expect(filter).toHaveClass("nx-chips");
  expect(screen.getByRole("button", { name: "All applications", pressed: true })).toBeInTheDocument();
  const nexeloq = screen.getByRole("button", { name: "Nexeloq" });
  expect(nexeloq.querySelector("img")).toHaveAttribute("src", "/brand/v2/app-icon-192.png");
  // The chip is the only outline: no pill nested inside it.
  expect(nexeloq.querySelector(".rounded-full.border")).toBeNull();
  await userEvent.click(nexeloq);
  expect(onProduct).toHaveBeenCalledWith("NEXELOQ");
});
