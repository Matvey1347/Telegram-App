import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { telegramUserAccountsApi } from "@/lib/api";
import { TelegramAccountCodeModal } from "./telegram-account-code-modal";

function setup() {
  const onDone = vi.fn();
  const pushToast = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TelegramAccountCodeModal open account={{ id: "a1", label: "Acc" } as never} onClose={vi.fn()}
        onDone={onDone} onNeedPassword={vi.fn()} onResend={vi.fn()} onSendSms={vi.fn()}
        showSmsFallback={false} isResending={false} pushToast={pushToast} />
    </QueryClientProvider>,
  );
  fireEvent.change(document.querySelector("input") as HTMLInputElement, { target: { value: "12345" } });
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  return { onDone, pushToast };
}

describe("TelegramAccountCodeModal save UX", () => {
  it("shows the body loader while confirming and keeps the code on error", async () => {
    let reject!: (error: unknown) => void;
    vi.spyOn(telegramUserAccountsApi, "confirmCode").mockReturnValue(new Promise((_, r) => { reject = r; }) as never);
    const { onDone, pushToast } = setup();
    await waitFor(() => expect(screen.getByRole("status")).toBeInTheDocument());
    reject({ response: { data: { message: "Bad code" } } });
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(pushToast).toHaveBeenCalledWith("Bad code", "error");
    expect(onDone).not.toHaveBeenCalled();
    expect(document.querySelector("input")).toHaveValue("12345");
  });

  it("calls onDone on success", async () => {
    vi.spyOn(telegramUserAccountsApi, "confirmCode").mockResolvedValue({ status: "ok" } as never);
    const { onDone } = setup();
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });
});
