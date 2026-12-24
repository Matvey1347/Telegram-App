import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TelegramAccountCodeModal } from "./telegram-account-code-modal";

const { confirmCode } = vi.hoisted(() => ({ confirmCode: vi.fn() }));

vi.mock("@/lib/api", () => ({
  telegramUserAccountsApi: { confirmCode },
}));

const account = { id: "a1", label: "Owner" } as never;

function setup(extra: Partial<Record<string, unknown>> = {}) {
  const props = {
    open: true,
    account,
    onClose: vi.fn(),
    onNeedPassword: vi.fn(),
    onDone: vi.fn(),
    onResend: vi.fn(),
    onSendSms: vi.fn(),
    showSmsFallback: true,
    isResending: false,
    pushToast: vi.fn(),
    ...extra,
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TelegramAccountCodeModal {...props} />
    </QueryClientProvider>,
  );
  return props;
}

describe("TelegramAccountCodeModal saving UX", () => {
  it("disables Confirm while the code is checked, then finishes on success", async () => {
    let finish: (v: unknown) => void = () => undefined;
    confirmCode.mockReturnValue(new Promise((r) => (finish = r)));
    const props = setup();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "123" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("Confirming…")).toBeTruthy();
    finish({ status: "connected" });
    await waitFor(() => expect(props.onDone).toHaveBeenCalled());
    expect(props.pushToast).toHaveBeenCalledWith(
      "Account connected.",
      "success",
    );
  });

  it("keeps the modal open and toasts the error when the code is rejected", async () => {
    confirmCode.mockRejectedValue(new Error("Bad code"));
    const props = setup();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(props.pushToast).toHaveBeenCalled());
    expect(props.onDone).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeTruthy();
  });

  it("shows resend progress", () => {
    setup({ isResending: true });
    expect(screen.getByText("Sending…")).toBeTruthy();
  });
});
