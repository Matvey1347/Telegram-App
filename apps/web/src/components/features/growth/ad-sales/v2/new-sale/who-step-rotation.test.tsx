import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { renderWithI18n } from "@/test/render-with-i18n";
import { WhoStep } from "./who-step";
import type { NewSale } from "./shared";

const data = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("@/lib/api", async original => ({ ...await original<typeof import("@/lib/api")>(), telegramAdSalesApi: { listLeadRotation: data.list } }));
vi.mock("@/components/features/workspace/member-select", () => ({ SELF_MEMBER: "self", MemberSelect: () => <div /> }));

it("selects the client and the advertised link together", async () => {
  const channel = { id: "channel", title: "City", photoUrl: null, link: { id: "link", url: "https://t.me/city" }, lastUsedAt: null, plannedAt: null };
  const client = { id: "buyer", displayName: "Alice", telegramUsername: "alice", photoUrl: null, totalSalesCount: 0, leadConfiguration: { hasChannel: true, hasPrice: true }, channels: [channel] };
  data.list.mockResolvedValue([client]);
  const pick = vi.fn(), setClientLink = vi.fn();
  const sale = { leads: true, externalSale: false, advertiserContact: "", selectedAdvertiserId: null, selectedAdvertiser: null, assignedMemberId: "", sellerChosen: false, setClientLink } as unknown as NewSale;
  const search = { query: "", searching: false, loading: false, settled: false, failed: false, found: [], pick, type: vi.fn(), settle: vi.fn() };
  renderWithI18n(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <WhoStep sale={sale} search={search} workspaceId="workspace" originTouchedRef={{ current: false }} onSeller={vi.fn()} onEdit={vi.fn()} />
  </QueryClientProvider>);
  fireEvent.click(await screen.findByRole("button", { name: /City/ }));
  expect(pick).toHaveBeenCalledWith(client);
  expect(setClientLink).toHaveBeenCalledWith({ advertiserId: "buyer", channelId: "channel", linkId: "link", label: "City", own: {}, urls: { link: "https://t.me/city" } });
});

it("retains a channel without a link so its price can be applied", async () => {
  const channel = { id: "channel-without-link", title: "No link", photoUrl: null, link: null, lastUsedAt: null, plannedAt: null };
  const client = { id: "buyer", displayName: "Alice", telegramUsername: "alice", photoUrl: null, totalSalesCount: 0, leadConfiguration: { hasChannel: true, hasPrice: true }, channels: [channel] };
  data.list.mockResolvedValue([client]);
  const pick = vi.fn(), setClientLink = vi.fn();
  const sale = { leads: true, externalSale: false, advertiserContact: "", selectedAdvertiserId: null, selectedAdvertiser: null, assignedMemberId: "", sellerChosen: false, setClientLink } as unknown as NewSale;
  const search = { query: "", searching: false, loading: false, settled: false, failed: false, found: [], pick, type: vi.fn(), settle: vi.fn() };
  renderWithI18n(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <WhoStep sale={sale} search={search} workspaceId="workspace" originTouchedRef={{ current: false }} onSeller={vi.fn()} onEdit={vi.fn()} />
  </QueryClientProvider>);
  fireEvent.click(await screen.findByRole("button", { name: /No link/ }));
  expect(setClientLink).toHaveBeenCalledWith({ advertiserId: "buyer", channelId: "channel-without-link", linkId: "", label: "No link", own: {} });
});

it("lets a channel be chosen after its link was filled in by the window, so the channel's price applies", async () => {
  const channel = { id: "channel", title: "City", photoUrl: null, link: { id: "link", url: "https://t.me/city" }, lastUsedAt: null, plannedAt: null };
  const client = { id: "buyer", displayName: "Alice", telegramUsername: "alice", photoUrl: null, totalSalesCount: 0, leadConfiguration: { hasChannel: true, hasPrice: true }, channels: [channel] };
  data.list.mockResolvedValue([client]);
  const setClientLink = vi.fn();
  const sale = { leads: true, externalSale: false, advertiserContact: "Alice", selectedAdvertiserId: "buyer", selectedAdvertiser: client, assignedMemberId: "", sellerChosen: false, setClientLink,
    clientLink: { advertiserId: "buyer", linkId: "link", label: "City", own: {}, fromPost: true, auto: true } } as unknown as NewSale;
  const search = { query: "", searching: false, loading: false, settled: false, failed: false, found: [], pick: vi.fn(), type: vi.fn(), settle: vi.fn() };
  renderWithI18n(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <WhoStep sale={sale} search={search} workspaceId="workspace" originTouchedRef={{ current: false }} onSeller={vi.fn()} onEdit={vi.fn()} />
  </QueryClientProvider>);
  fireEvent.click(await screen.findByRole("button", { name: /City/ }));
  expect(setClientLink).toHaveBeenCalledWith({ advertiserId: "buyer", channelId: "channel", linkId: "link", label: "City", own: {}, urls: { link: "https://t.me/city" } });
});
