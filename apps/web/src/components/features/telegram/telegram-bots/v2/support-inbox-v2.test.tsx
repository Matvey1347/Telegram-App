import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { telegramSupportApi } from "@/lib/features/telegram/telegram-support-api";
import { SupportInboxV2 } from "./support-inbox-v2";

let locale = "ru";
vi.mock("@/providers/i18n-provider", () => ({ useOptionalI18n: () => ({ locale }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderInbox(onProduct = vi.fn()) {
  vi.spyOn(telegramSupportApi, "list").mockResolvedValue({ items: [], nextCursor: null });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SupportInboxV2 onProduct={onProduct} />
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
  expect(nexeloq.querySelector("img")).toHaveAttribute("src", "/brand/v2/nexeloq-circle.png");
  expect(screen.getByRole("button", { name: "Groshly" }).querySelector("img")).toHaveAttribute("src", "/brand/groshly-icon-transparent.png");
  // The chip is the only outline: no pill nested inside it.
  expect(nexeloq.querySelector(".rounded-full.border")).toBeNull();
  await userEvent.click(nexeloq);
  expect(onProduct).toHaveBeenCalledWith("NEXELOQ");
});
