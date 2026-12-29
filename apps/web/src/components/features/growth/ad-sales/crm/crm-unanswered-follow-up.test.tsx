import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "@/providers/i18n-provider";
import { ToastProvider } from "@/providers/toast-provider";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { CrmUnansweredFollowUp } from "./crm-unanswered-follow-up";

const track = vi.hoisted(() => vi.fn());
vi.mock("@/lib/features/growth/telegram-crm-api", () => ({ telegramCrmApi: { admitFollowUpMailing: vi.fn() } }));
vi.mock("@/providers/workspace-jobs-provider", () => ({ useWorkspaceJobs: () => ({ track }) }));

const mailing = vi.mocked(telegramCrmApi.admitFollowUpMailing);
const admission = { job: { id: "job-1" }, replayed: false } as never;
async function open() {
  render(<ToastProvider><CrmUnansweredFollowUp workspaceId="w" /></ToastProvider>);
  await userEvent.click(screen.getByRole("button", { name: /Send message/ }));
  await userEvent.type(screen.getByLabelText("Telegram message"), "Привет");
}
const confirm = () => userEvent.click(screen.getByRole("button", { name: /Confirm sending/ }));
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.setItem("selected-workspace-id", "w");
});

describe("CRM unanswered follow-up modal", () => {
  it("hands the text to a server job and closes once the job is taken", async () => {
    let take!: () => void;
    mailing.mockReturnValue(new Promise((resolve) => { take = () => resolve(admission); }));
    await open();
    await confirm();
    expect(await screen.findByRole("dialog")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: /Confirm sending/ })).toBeDisabled();
    expect(mailing).toHaveBeenCalledExactlyOnceWith("w", "Привет", expect.any(String));
    take();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(track).toHaveBeenCalledExactlyOnceWith({ id: "job-1" });
  });

  it("keeps the text when the answer was lost and asks for the same mailing again", async () => {
    mailing.mockRejectedValueOnce(new Error("Network Error")).mockResolvedValueOnce(admission);
    await open();
    await confirm();
    await waitFor(() => expect(screen.getByRole("button", { name: /Confirm sending/ })).toBeEnabled());
    expect(screen.getByLabelText("Telegram message")).toHaveValue("Привет");
    await confirm();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(mailing.mock.calls[1]?.[2]).toBe(mailing.mock.calls[0]?.[2]);
  });

  it.each([
    ["CRM_MAILING_NO_RECIPIENTS", "Писать некому: все клиенты ответили."],
    ["WORKSPACE_JOB_SUBJECT_BUSY", "Здесь ещё идёт другая операция. Дождитесь её окончания."],
  ])("explains the refusal %s in Russian", async (code, text) => {
    mailing.mockRejectedValueOnce(Object.assign(new Error("Request failed"), {
      isAxiosError: true,
      response: { status: 409, data: { code, message: "English text" } },
    }));
    render(<I18nProvider initialLocale="ru"><ToastProvider><CrmUnansweredFollowUp workspaceId="w" /></ToastProvider></I18nProvider>);
    await userEvent.click(screen.getByRole("button", { name: /Отправить сообщение/ }));
    await userEvent.type(screen.getByRole("textbox"), "Привет");
    await userEvent.click(screen.getByRole("button", { name: /Подтвердить отправку/ }));
    expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);
    expect(screen.queryByText("English text")).toBeNull();
    expect(screen.getByRole("textbox")).toHaveValue("Привет");
  });
});
