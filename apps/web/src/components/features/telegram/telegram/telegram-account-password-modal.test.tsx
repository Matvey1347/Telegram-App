import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TelegramUserAccount } from "@/lib/api";
import { TelegramAccountPasswordModal } from "./telegram-account-password-modal";

// Plain delegate: a vi.fn() returning a rejected promise leaks an unhandled rejection.
const calls = vi.hoisted(() => ({ count: 0, impl: (() => Promise.resolve({})) as () => Promise<unknown> }));
vi.mock("@/lib/api", () => ({
  telegramUserAccountsApi: { confirmPassword: () => { calls.count += 1; return calls.impl(); } },
}));
const confirmPassword = {
  reset: () => { calls.count = 0; },
  mockReturnValue: (promise: Promise<unknown>) => { calls.impl = () => promise; },
  mockResolvedValue: (value: unknown) => { calls.impl = () => Promise.resolve(value); },
};

const account = { id: "a1", label: "Main" } as TelegramUserAccount;

function setup() {
  const onDone = vi.fn();
  const onClose = vi.fn();
  const pushToast = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TelegramAccountPasswordModal open account={account} onClose={onClose} onDone={onDone} pushToast={pushToast} />
    </QueryClientProvider>,
  );
  const input = document.querySelector<HTMLInputElement>("input[type=password]")!;
  fireEvent.change(input, { target: { value: "secret-pass" } });
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  return { onDone, pushToast, input };
}

describe("TelegramAccountPasswordModal", () => {
  beforeEach(() => confirmPassword.reset());

  it("shows the body loader and no loading toast while confirming", async () => {
    let release: (value: unknown) => void = () => undefined;
    confirmPassword.mockReturnValue(new Promise((resolve) => { release = resolve; }));
    const { pushToast, onDone } = setup();
    await waitFor(() => expect(document.querySelector("[data-modal-loader]")).not.toBeNull());
    expect(pushToast).not.toHaveBeenCalledWith(expect.anything(), "loading");
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
    release({});
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it("keeps the window open with the typed value and no loader on error", async () => {
    let fail: (reason: unknown) => void = () => undefined;
    confirmPassword.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    const { pushToast, onDone, input } = setup();
    await waitFor(() => expect(calls.count).toBe(1));
    fail({ response: { data: { message: "Wrong password" } } });
    await waitFor(() => expect(pushToast).toHaveBeenCalledWith("Wrong password", "error"));
    await waitFor(() => expect(document.querySelector("[data-modal-loader]")).toBeNull());
    expect(onDone).not.toHaveBeenCalled();
    expect(input.value).toBe("secret-pass");
  });

  it("finishes with one success alert on success", async () => {
    confirmPassword.mockResolvedValue({});
    const { pushToast, onDone } = setup();
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(pushToast).toHaveBeenCalledWith("Account connected.", "success");
  });
});
