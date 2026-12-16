import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@/providers/toast-provider";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { CrmUnansweredFollowUp } from "./crm-unanswered-follow-up";

vi.mock("@/lib/features/growth/telegram-crm-api", () => ({ telegramCrmApi: { listUnansweredRecipients: vi.fn(), sendManualMessage: vi.fn() } }));

const page = { items: [{ conversationId: "c1", waterline: "w1" }], nextCursor: null };
async function open() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><ToastProvider><CrmUnansweredFollowUp workspaceId="w" /></ToastProvider></QueryClientProvider>);
  await userEvent.click(screen.getByRole("button", { name: /Отправить сообщение/ }));
  await userEvent.type(screen.getByLabelText("Сообщение Telegram"), "Привет");
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(telegramCrmApi.listUnansweredRecipients).mockResolvedValue(page as never);
});

describe("CRM unanswered follow-up modal", () => {
  it("shows the body loader without a Processing text and closes on success", async () => {
    let finish!: () => void;
    vi.mocked(telegramCrmApi.sendManualMessage).mockReturnValue(new Promise((resolve) => { finish = () => resolve({} as never); }));
    await open();
    await userEvent.click(screen.getByRole("button", { name: /Подтвердить отправку/ }));
    expect(await screen.findByRole("dialog")).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText(/Отправка…|Processing/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Подтвердить отправку/ })).toBeDisabled();
    finish();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
  it("keeps the window open with the typed text and no loader after a failure", async () => {
    vi.mocked(telegramCrmApi.sendManualMessage).mockRejectedValue({ response: { data: { errorCode: "FLOOD_WAIT" } } });
    await open();
    await userEvent.click(screen.getByRole("button", { name: /Подтвердить отправку/ }));
    expect(await screen.findByText(/Рассылка остановлена/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Подтвердить отправку/ })).toBeEnabled();
    expect(screen.getByLabelText("Сообщение Telegram")).toHaveValue("Привет");
    expect(screen.getByRole("dialog")).not.toHaveAttribute("aria-busy");
  });
});
