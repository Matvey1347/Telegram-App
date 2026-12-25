import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { TelegramAdvertiserChannel, TelegramAdvertiserLink } from "@telegram-system/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CrmClientLinks } from "./crm-client-links";

const api = vi.hoisted(() => ({
  listAdvertiserLinks: vi.fn(),
  createAdvertiserLink: vi.fn(),
  updateAdvertiserLink: vi.fn(),
  listAdvertiserChannels: vi.fn(),
  createAdvertiserChannel: vi.fn(),
  renameAdvertiserChannel: vi.fn(),
  checkAdvertiserChannel: vi.fn(),
  archiveAdvertiserChannel: vi.fn(),
  restoreAdvertiserChannel: vi.fn(),
}));
const importChannel = vi.hoisted(() => vi.fn());
const access = vi.hoisted(() => ({ isOwner: true }));
vi.mock("@/lib/api", () => ({ telegramAdSalesApi: api, telegramChannelsApi: { import: importChannel } }));
vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance: { design: "v2" } }) }));
vi.mock("@/providers/auth-provider", () => ({
  useAuth: () => ({ workspace: { access: { isOwner: access.isOwner, permissionKeys: [] } } }),
}));

const link = (over: Partial<TelegramAdvertiserLink> = {}): TelegramAdvertiserLink => ({
  id: "link-1", advertiserId: "client-1", channelName: "Cooking", channelId: "channel-1", name: "Morning",
  addedOn: "2026-12-01", url: "t.me/+one", archivedAt: null, lastUsedAt: null, plannedAt: null, ...over,
});
const channel = (over: Partial<TelegramAdvertiserChannel> = {}): TelegramAdvertiserChannel => ({
  id: "channel-1", advertiserId: "client-1", title: "🍳 Cooking", photoUrl: null, telegramChannelId: null,
  access: null, accessCheckedAt: null, archivedAt: null, lastUsedAt: null, plannedAt: null, links: [link()], ...over,
});

const show = (canEdit = true) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CrmClientLinks advertiserId="client-1" canEdit={canEdit} />
    </QueryClientProvider>,
  );
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("the client's channels", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    access.isOwner = true;
    api.listAdvertiserLinks.mockResolvedValue([link()]);
    api.listAdvertiserChannels.mockResolvedValue([channel()]);
  });

  it("shows a channel by its name without emoji, with its links once", async () => {
    show();
    expect(await screen.findByText("Cooking")).toBeInTheDocument();
    expect(screen.queryByText(/🍳/)).toBeNull();
    expect(screen.getAllByRole("link", { name: "t.me/+one" })).toHaveLength(1);
    expect(screen.getByText("Morning")).toBeInTheDocument();
    expect(screen.queryByText("Links without a channel")).toBeNull();
  });

  it("keeps links saved before channels in a list of their own", async () => {
    api.listAdvertiserLinks.mockResolvedValue([link(), link({ id: "old", channelId: null, name: null, channelName: "Travel", url: "t.me/old" })]);
    show();
    expect(await screen.findByText("Links without a channel")).toBeInTheDocument();
    expect(screen.getByText("Travel")).toBeInTheDocument();
  });

  it.each([
    [{ access: "NONE" as const, accessCheckedAt: "2026-12-05T10:00:00.000Z" }, /No access given · checked 5 Dec/],
    [{ access: "ADMIN" as const, telegramChannelId: "own" }, /^Our admin is there$/],
    [{ access: "ADMIN" as const }, /but the channel is not in Nexeloq/],
    [{ access: null, accessCheckedAt: null }, /^Access not checked$/],
  ])("says what is known about the access: %#", async (over, text) => {
    api.listAdvertiserChannels.mockResolvedValue([channel(over)]);
    show();
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it("adds a channel by its link alone", async () => {
    api.createAdvertiserChannel.mockResolvedValue(channel());
    show();
    await screen.findByText("Cooking");
    expect(screen.queryByLabelText("Channel name")).toBeNull();
    type("Link to the channel", " t.me/+new ");
    press("Add channel");
    await waitFor(() => expect(api.createAdvertiserChannel).toHaveBeenCalledWith("client-1", { url: "t.me/+new" }));
  });

  it("asks for the name, and says why, when Telegram did not show the channel", async () => {
    api.createAdvertiserChannel
      .mockRejectedValueOnce({ response: { status: 422, data: { code: "CHANNEL_NAME_REQUIRED", problem: "ACCOUNTS_PUBLISH" } } })
      .mockResolvedValue(channel());
    show();
    await screen.findByText("Cooking");
    type("Link to the channel", "t.me/+new");
    press("Add channel");
    expect(await screen.findByRole("alert")).toHaveTextContent(/Every connected account publishes.*Type the channel name/);
    type("Channel name", "Books");
    press("Add channel");
    await waitFor(() => expect(api.createAdvertiserChannel).toHaveBeenLastCalledWith("client-1", { url: "t.me/+new", title: "Books" }));
  });

  it("adds any number of named links to a channel", async () => {
    api.createAdvertiserLink.mockResolvedValue(link());
    show();
    await screen.findByText("Cooking");
    press("Add link");
    type("Link name (optional)", "Evening");
    type("Link", "t.me/+two");
    press("Save");
    await waitFor(() =>
      expect(api.createAdvertiserLink).toHaveBeenCalledWith("client-1", { channelId: "channel-1", name: "Evening", url: "t.me/+two" }));
  });

  it("does not send the old channel name when only the address was changed", async () => {
    // The channel is renamed elsewhere while this form stays open.
    api.listAdvertiserLinks.mockResolvedValue([link({ channelId: null, name: null })]);
    api.listAdvertiserChannels.mockResolvedValue([]);
    api.updateAdvertiserLink.mockResolvedValue(link());
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Edit Cooking" }));
    type("Link", "t.me/+fixed");
    press("Save");
    await waitFor(() => expect(api.updateAdvertiserLink).toHaveBeenCalledWith("client-1", "link-1", { url: "t.me/+fixed" }));
  });

  it("checks again and tells why there was no answer", async () => {
    api.checkAdvertiserChannel.mockResolvedValue({ channel: channel(), problem: "LIMITED" });
    show();
    await screen.findByText("Cooking");
    press("Check Cooking again");
    expect(await screen.findByRole("alert")).toHaveTextContent("Telegram asks to wait");
  });

  it("adds a channel to Nexeloq only by a press, in the usual window", async () => {
    api.listAdvertiserChannels.mockResolvedValue([channel({ access: "ADMIN" })]);
    api.checkAdvertiserChannel.mockResolvedValue({ channel: channel(), problem: null });
    importChannel.mockResolvedValue({});
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Add channel to Nexeloq" }));
    expect(importChannel).not.toHaveBeenCalled();
    const window = await screen.findByRole("dialog");
    expect(within(window).getByDisplayValue("t.me/+one")).toBeInTheDocument();
    fireEvent.click(within(window).getByRole("button", { name: "Import" }));
    await waitFor(() => expect(importChannel).toHaveBeenCalledWith({ input: "t.me/+one" }));
    await waitFor(() => expect(api.checkAdvertiserChannel).toHaveBeenCalledWith("client-1", "channel-1"));
  });

  it("does not offer that to someone who may not add channels", async () => {
    access.isOwner = false;
    api.listAdvertiserChannels.mockResolvedValue([channel({ access: "ADMIN" })]);
    show();
    await screen.findByText("Cooking");
    expect(screen.queryByRole("button", { name: "Add channel to Nexeloq" })).toBeNull();
  });

  it("offers no changes to a reader", async () => {
    show(false);
    await screen.findByText("Cooking");
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Show archive"]);
  });
});
