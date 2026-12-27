import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CLIENT_CHANNEL_TAKEN, type TelegramAdvertiserChannel } from "@telegram-system/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ClientChannelCard } from "./crm-client-channel";

const api = vi.hoisted(() => ({ listAdvertiserChannelOptions: vi.fn(), chooseAdvertiserChannel: vi.fn() }));
const me = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ telegramAdSalesApi: api, authApi: { me } }));

const unknown = { state: "unknown" as const, through: [] };
const channel = (over: Partial<TelegramAdvertiserChannel> = {}): TelegramAdvertiserChannel => ({
  id: "channel-1", advertiserId: "client-1", title: "Closed", photoUrl: null, telegramChannelId: null,
  access: unknown, chosen: false, archivedAt: null, lastUsedAt: null, plannedAt: null, links: [], ...over,
});
const show = (over: Partial<TelegramAdvertiserChannel> = {}, props: { canEdit?: boolean; archived?: boolean } = {}) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ClientChannelCard channel={channel(over)} canEdit archived={false} {...props} />
    </QueryClientProvider>,
  );
const rights = (isOwner: boolean, ...permissionKeys: string[]) => me.mockResolvedValue({ workspace: { access: { isOwner, permissionKeys } } });
const button = (name: string) => screen.queryByRole("button", { name });
const press = async (name: string | RegExp) => fireEvent.click(await screen.findByRole("button", { name }));

describe("choosing which channel of ours it is", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    rights(true);
    api.listAdvertiserChannelOptions.mockResolvedValue([
      { id: "place-3", title: "Zoo", username: null, canManageInviteLinks: true },
      { id: "place-1", title: "🍳 Cooking", username: "cooking", canManageInviteLinks: true },
      { id: "place-2", title: "Travel", username: "travel", canManageInviteLinks: false },
    ]);
    api.chooseAdvertiserChannel.mockResolvedValue(channel({ chosen: true }));
  });

  it("reads the list only when asked and saves the chosen channel", async () => {
    show();
    await screen.findByRole("button", { name: "Choose the channel" });
    expect(api.listAdvertiserChannelOptions).not.toHaveBeenCalled();
    await press("Choose the channel");
    await waitFor(() => expect(api.listAdvertiserChannelOptions).toHaveBeenCalledWith("client-1"));
    await press(/Which channel is it: Closed/);
    expect(await screen.findByText("no links · @travel")).toBeInTheDocument();
    const [cooking, zoo] = ["Cooking", "Zoo"].map((name) => screen.getByText(name));
    expect(cooking.compareDocumentPosition(zoo)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.queryByText(/🍳/)).toBeNull();
    fireEvent.click(screen.getByText("Cooking"));
    await waitFor(() => expect(api.chooseAdvertiserChannel).toHaveBeenCalledWith("client-1", "channel-1", "place-1"));
    expect(await screen.findByRole("button", { name: "Choose the channel" })).toBeInTheDocument();
  });

  it("names the chosen channel so that a wrong one is seen, also to who cannot change it", async () => {
    rights(false);
    show({ chosen: true, chosenTitle: "🍳 Cooking" });
    expect(await screen.findByText("Chosen: Cooking")).toBeInTheDocument();
    await new Promise((done) => setTimeout(done, 20));
    expect(button("Change the channel")).toBeNull();
  });

  it("takes a wrong choice back", async () => {
    show({ chosen: true, access: { state: "links", through: [] } });
    await press("Change the channel");
    await press("Remove the choice");
    await waitFor(() => expect(api.chooseAdvertiserChannel).toHaveBeenCalledWith("client-1", "channel-1", null));
  });

  it("says that the client already has the channel", async () => {
    api.chooseAdvertiserChannel.mockRejectedValue({ response: { status: 409, data: { message: CLIENT_CHANNEL_TAKEN } } });
    show({ chosen: true });
    await press("Change the channel");
    await press("Remove the choice");
    expect(await screen.findByRole("alert")).toHaveTextContent("The client already has this channel");
  });

  it("says when the list was not read", async () => {
    api.listAdvertiserChannelOptions.mockRejectedValue(new Error("down"));
    show();
    await press("Choose the channel");
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the channels");
  });

  it.each([
    ["the channel is known by its link", { access: { state: "none" as const, through: [] } }, {}],
    ["the channel is ours", { telegramChannelId: "own-1" }, {}],
    ["the API was released earlier", { chosen: undefined }, {}],
    ["the client cannot be edited", {}, { canEdit: false }],
    ["the channel is archived", {}, { archived: true }],
  ])("offers nothing when %s", async (_, over, props) => {
    show(over, props);
    await new Promise((done) => setTimeout(done, 20));
    expect(button("Choose the channel")).toBeNull();
    expect(button("Change the channel")).toBeNull();
  });

  it.each([
    ["mtproto.manageOwn", true],
    ["mtproto.manageAny", true],
    ["adSales.crm.editAny", false],
  ])("follows the right to accounts: %s", async (key, offered) => {
    rights(false, key);
    show();
    await waitFor(() => expect(me).toHaveBeenCalled());
    await new Promise((done) => setTimeout(done, 20));
    expect(Boolean(button("Choose the channel"))).toBe(offered);
  });
});
