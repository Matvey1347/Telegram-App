import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "@/components/ui/v2/dialog-test";
import type { Account, TelegramChannel } from "@/lib/api";
import { telegramChannelNetworksApi } from "@/lib/api";
import { mutualPromotionFoldersApi } from "@/lib/features/growth/mutual-promotion-folders-api";
import { renderWithI18n } from "@/test/render-with-i18n";
import { FolderWizard } from "./folder-wizard";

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

function open() {
  const spies = { onSubmit: vi.fn().mockResolvedValue(undefined), onClose: vi.fn(), onKind: vi.fn() };
  renderWithI18n(<QueryClientProvider client={new QueryClient()}>
    <FolderWizard timezone="Europe/Warsaw" channels={channels} accounts={accounts} resourcesLoading={false} resourcesError={false} {...spies} />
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
  await user.type(screen.getByLabelText("Amount, USD"), "12,50");
  await press("Next");
  expect(screen.getByText("12.50 USD · Main")).toBeVisible();
  await press("Create folder");
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  expect(onSubmit.mock.calls[0][0]).toMatchObject({
    title: "Winter", expenseAllocation: { mode: "EQUAL", accountId: "main", totalAmount: 12.5 },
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
