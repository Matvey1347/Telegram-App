import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "@/components/ui/v2/dialog-test";
import type { Account, TelegramChannel } from "@/lib/api";
import { telegramChannelNetworksApi, telegramChannelsApi } from "@/lib/api";
import { mutualPromotionFoldersApi } from "@/lib/features/growth/mutual-promotion-folders-api";
import { renderWithI18n } from "@/test/render-with-i18n";
import { emptyFolderDraft, type ParticipantDraft } from "../mutual-promotion-form-types";
import { FolderWizard } from "./folder-wizard";

vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn(), startOperation: vi.fn() }) }));

const channels = ["a", "b"].map((id) => ({ id, title: `Channel ${id}` }) as TelegramChannel);
const accounts = [{ id: "main", name: "Main", currency: "USD" }, { id: "spare", name: "Spare", currency: "EUR" }] as Account[];
let clock = 0;

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(performance, "now").mockImplementation(() => clock += 1000);
  vi.spyOn(telegramChannelNetworksApi, "listOptions").mockResolvedValue([]);
  vi.spyOn(mutualPromotionFoldersApi, "inviteLinkOptions").mockImplementation(async ({ channelIds }) => channelIds.map((id) =>
    ({ id: `l-${id}`, telegramChannelId: id, name: `Link ${id}`, url: `https://t.me/+${id}`, available: true })) as never);
});
afterEach(() => { vi.restoreAllMocks(); });

function open(props: Partial<ComponentProps<typeof FolderWizard>> = {}) {
  const spies = { onSubmit: vi.fn().mockResolvedValue(undefined), onClose: vi.fn(), onKind: vi.fn() };
  renderWithI18n(<QueryClientProvider client={new QueryClient()}>
    <FolderWizard timezone="Europe/Warsaw" channels={channels} accounts={accounts} resourcesLoading={false} resourcesError={false} {...spies} {...props} />
  </QueryClientProvider>);
  const user = userEvent.setup();
  return { ...spies, user, press: (name: string) => user.click(screen.getByRole("button", { name })) };
}

it("creates a paid folder with one shared expense and leaves the next screen to the caller", async () => {
  const { user, press, onSubmit, onClose } = open();
  expect(screen.getByRole("button", { name: "Folder" })).toHaveAttribute("aria-pressed", "true");
  await press("Next");
  expect(screen.getByRole("alert")).toHaveTextContent("Name the folder.");
  await user.type(screen.getByLabelText("Title"), "Winter");
  await press("Next");
  await user.click(screen.getByRole("checkbox", { name: /Channel a/ }));
  await user.click(screen.getByRole("checkbox", { name: /Channel b/ }));
  expect(await screen.findByText("Link b")).toBeInTheDocument();
  await press("Next: 2 channels");
  await user.click(screen.getByRole("switch", { name: /Paid participation/ }));
  await press("Next");
  expect(screen.getByRole("alert")).toHaveTextContent("Set the participation cost.");
  await press("Account");
  await user.click(screen.getByRole("option", { name: "Spare" }));
  await user.type(screen.getByLabelText("Amount, EUR"), "12,50");
  await press("Next");
  expect(screen.getByText("12.50 EUR · Spare")).toBeVisible();
  await press("Create folder");
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  expect(onSubmit.mock.calls[0][0]).toMatchObject({
    title: "Winter", expenseAllocation: { mode: "EQUAL", accountId: "spare", totalAmount: 12.5 },
    participants: [{ telegramChannelId: "a", role: "PAID", inviteLinkId: "l-a" }, { telegramChannelId: "b", role: "PAID", inviteLinkId: "l-b" }],
  });
  // The caller opens the created folder, where posts are added; closing here would hide it.
  await waitFor(() => expect(localStorage).toHaveLength(0));
  expect(onClose).not.toHaveBeenCalled();
});

it("does not let a channel without a tracking link through", async () => {
  vi.mocked(mutualPromotionFoldersApi.inviteLinkOptions).mockResolvedValue([]);
  const { user, press, onKind } = open();
  await press("Mutual");
  expect(onKind).toHaveBeenCalledWith("DIRECT_MUTUAL");
  await user.type(screen.getByLabelText("Title"), "Winter");
  await press("Next");
  await user.click(screen.getByRole("checkbox", { name: /Channel a/ }));
  await waitFor(() => expect(mutualPromotionFoldersApi.inviteLinkOptions).toHaveBeenCalled());
  await press("Next: 1 channel");
  expect(await screen.findByRole("alert")).toHaveTextContent("No tracking link: Channel a.");
});

it.each(["Back", "Cancel"])("returns from the new link window with %s and keeps what was entered", async (leave) => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(telegramChannelsApi, "inviteLinkAccounts").mockResolvedValue([]);
  const { user, press, onClose } = open();
  await user.type(screen.getByLabelText("Title"), "Winter");
  await press("Next");
  await user.click(screen.getByRole("checkbox", { name: /Channel a/ }));
  await user.click(screen.getByText(/^More:/));
  await press("New, only for this folder: 1");
  const link = within(screen.getByRole("dialog", { name: "New link" }));
  await user.click(link.getByRole("button", { name: leave }));
  expect(screen.queryByRole("dialog", { name: "New link" })).toBeNull();
  expect(screen.getByRole("checkbox", { name: /Channel a/ })).toBeChecked();
  await press("Back");
  expect(screen.getByLabelText("Title")).toHaveValue("Winter");
  expect(onClose).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

/** A draft left in the classic window, where every channel may have an expense of its own. */
function classicDraft(...participants: Partial<ParticipantDraft>[]) {
  const now = new Date().toISOString(), form = { ...emptyFolderDraft("Europe/Warsaw"), title: "Winter",
    participants: participants.map((item, i) => ({ channelId: "ab"[i], role: "PAID", inviteLinkId: `l-${"ab"[i]}`, accountId: "", amount: "", ...item })) };
  localStorage.setItem("mutual-promotion-folder:draft:default", JSON.stringify({ version: 3, drafts: [{ id: "old", createdAt: now, updatedAt: now, schemaVersion: 1, form }] }));
  return open({ initialDraftId: "old" });
}

it("shows and saves the expenses a classic draft has per channel", async () => {
  const { user, press, onSubmit } = classicDraft({ accountId: "main", amount: "30" }, { role: "PUBLISHER" });
  await waitFor(() => expect(screen.getByLabelText("Title")).toHaveValue("Winter"));
  await press("Next");
  expect(screen.getByText(/differs per channel/)).toBeInTheDocument();
  await press("Next: 2 channels");
  expect(screen.getByRole("switch", { name: /Paid participation/ })).toBeChecked();
  expect(screen.getByRole("switch", { name: /Paid participation/ }).querySelector("[data-shared-switch]"))
    .toHaveClass("bg-emerald-600");
  const amount = screen.getByLabelText("Channel a, USD");
  await user.clear(amount);
  await press("Next");
  expect(screen.getByRole("alert")).toHaveTextContent("Channel a");
  await user.type(amount, "45");
  await press("Next");
  expect(screen.getByText("Channel a: 45 USD · Main")).toBeVisible();
  expect(screen.getByText(/Channel a: Paid participation\s+Channel b: I publish/)).toBeVisible();
  await press("Create folder");
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  expect(onSubmit.mock.calls[0][0]).toMatchObject({ expenseAllocation: null, participants: [
    { telegramChannelId: "a", role: "PAID", expense: { accountId: "main", amount: 45 } }, { telegramChannelId: "b", role: "PUBLISHER", expense: null }] });
});

it("records nothing once the expenses of a classic draft are switched off", async () => {
  const { user, press, onSubmit } = classicDraft({ accountId: "main", amount: "30" }, { accountId: "spare", amount: "10" });
  await waitFor(() => expect(screen.getByLabelText("Title")).toHaveValue("Winter"));
  await press("Next");
  await press("Next: 2 channels");
  await user.click(screen.getByRole("switch", { name: /Paid participation/ }));
  expect(screen.getByRole("switch", { name: /Paid participation/ })).not.toBeChecked();
  await press("Next");
  await press("Create folder");
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  expect(onSubmit.mock.calls[0][0]).toMatchObject({ expenseAllocation: null, participants: [{ expense: null }, { expense: null }] });
});

it("replaces the expenses of a classic draft with one shared amount", async () => {
  const { user, press, onSubmit } = classicDraft({ accountId: "main", amount: "30" }, { accountId: "main", amount: "10" });
  await waitFor(() => expect(screen.getByLabelText("Title")).toHaveValue("Winter"));
  await press("Next");
  await press("Next: 2 channels");
  await press("One amount for all channels");
  await user.type(screen.getByLabelText("Amount, USD"), "50");
  await press("Next");
  expect(screen.getByText("50 USD · Main")).toBeVisible();
  await press("Create folder");
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  expect(onSubmit.mock.calls[0][0]).toMatchObject({ expenseAllocation: { totalAmount: 50 }, participants: [{ expense: null }, { expense: null }] });
});
