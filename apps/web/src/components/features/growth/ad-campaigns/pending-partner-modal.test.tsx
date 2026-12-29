import { keepPreviousData, onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { CrossPromotionPendingPlacement, CrossPromotionPlan } from "@telegram-system/shared";
import "@/components/ui/v2/dialog-test";
import { promosApi, type TelegramChannel } from "@/lib/api";
import { renderWithI18n } from "@/test/render-with-i18n";
import { PendingPartnerModal } from "./pending-partner-modal";

vi.mock("@/lib/api", async (original) => ({
  ...await original<object>(),
  getAllTelegramChannelInviteLinks: vi.fn().mockResolvedValue([{ id: "link", name: "Tracking link", url: "https://t.me/+example", telegramChannelId: "channel" }]),
}));
afterEach(() => vi.restoreAllMocks());

it.each([false, true])("adds a partner debt with a repeated channel: %s", async (repeated) => {
  const promo = { id: "promo", title: "Ready promo", text: "Join {{invite_link}}", imageUrls: [], buttonRows: [], status: "active" };
  vi.spyOn(promosApi, "listPage").mockResolvedValue({ items: [promo], pagination: { totalPages: 1 } } as never);
  vi.spyOn(promosApi, "get").mockResolvedValue(promo as never);
  const pending = { id: "debt", side: "PARTNER", targetChannelId: "channel", placements: [], createdAt: "2029-01-01T00:00:00Z" } as CrossPromotionPendingPlacement;
  const plan = { title: "VP", targets: repeated ? [{ telegramChannelId: "channel", inviteLinkId: "previous" }] : [] } as CrossPromotionPlan;
  const submit = vi.fn().mockResolvedValue(undefined);
  renderWithI18n(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <PendingPartnerModal plan={plan} pending={pending} channels={[{ id: "channel", title: "Our channel" } as TelegramChannel]} onClose={vi.fn()} onSubmit={submit} />
  </QueryClientProvider>);
  await waitFor(() => expect(screen.getByRole("button", { name: "Choose a promo" })).toBeEnabled());
  await userEvent.click(screen.getByRole("button", { name: "Choose a promo" }));
  await userEvent.click(await screen.findByRole("button", { name: /Ready promo/ }));
  await userEvent.click(await screen.findByRole("button", { name: "Choose an invite link" }));
  await userEvent.click(await screen.findByRole("option", { name: /Tracking link/ }));
  await userEvent.click(screen.getByRole("button", { name: "Add post" }));
  await waitFor(() => expect(submit).toHaveBeenCalledOnce());
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ target: { ...(repeated ? { clientId: "debt" } : {}), telegramChannelId: "channel", promoId: "promo", inviteLinkId: "link" }, placements: [], post: expect.objectContaining({ text: "Join https://t.me/+example" }) }));
});

it("does not close the debt with a post that omits its tracking link", async () => {
  const promo = { id: "promo", title: "No link", text: "Join us", imageUrls: [], buttonRows: [], status: "active" };
  vi.spyOn(promosApi, "listPage").mockResolvedValue({ items: [promo], pagination: { totalPages: 1 } } as never);
  vi.spyOn(promosApi, "get").mockResolvedValue(promo as never);
  const pending = { id: "debt", side: "PARTNER", targetChannelId: "channel", placements: [], createdAt: "2029-01-01T00:00:00Z" } as CrossPromotionPendingPlacement;
  const submit = vi.fn();
  renderWithI18n(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <PendingPartnerModal plan={{ title: "VP" } as CrossPromotionPlan} pending={pending} channels={[]} onClose={vi.fn()} onSubmit={submit} />
  </QueryClientProvider>);
  await waitFor(() => expect(screen.getByRole("button", { name: "Choose a promo" })).toBeEnabled());
  await userEvent.click(screen.getByRole("button", { name: "Choose a promo" }));
  await userEvent.click(await screen.findByRole("button", { name: /No link/ }));
  await userEvent.click(await screen.findByRole("button", { name: "Choose an invite link" }));
  await userEvent.click(await screen.findByRole("option", { name: /Tracking link/ }));
  expect(await screen.findByRole("alert")).toHaveTextContent("The promo must contain the selected invite link.");
  expect(screen.getByRole("button", { name: "Add post" })).toBeDisabled();
  expect(submit).not.toHaveBeenCalled();
});

it("reloads the promo after it is edited before the window is opened again", async () => {
  const promo = { id: "promo", title: "Ready promo", text: "Old {{invite_link}}", imageUrls: [], buttonRows: [], status: "active" };
  vi.spyOn(promosApi, "listPage").mockResolvedValue({ items: [promo], pagination: { totalPages: 1 } } as never);
  const get = vi.spyOn(promosApi, "get").mockResolvedValue(promo as never);
  const pending = { id: "debt", side: "PARTNER", targetChannelId: "channel", placements: [], createdAt: "2029-01-01T00:00:00Z" } as CrossPromotionPendingPlacement;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const window = () => <QueryClientProvider client={client}><PendingPartnerModal plan={{ title: "VP" } as CrossPromotionPlan} pending={pending} channels={[]} onClose={vi.fn()} onSubmit={vi.fn()} /></QueryClientProvider>;
  const first = renderWithI18n(window());
  await waitFor(() => expect(screen.getByRole("button", { name: "Choose a promo" })).toBeEnabled());
  await userEvent.click(screen.getByRole("button", { name: "Choose a promo" }));
  await userEvent.click(await screen.findByRole("button", { name: /Ready promo/ }));
  await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
  first.unmount();
  await client.invalidateQueries({ queryKey: ["promos"] });
  get.mockResolvedValue({ ...promo, text: "New {{invite_link}}" } as never);
  renderWithI18n(window());
  await waitFor(() => expect(screen.getByRole("button", { name: "Choose a promo" })).toBeEnabled());
  await userEvent.click(screen.getByRole("button", { name: "Choose a promo" }));
  await userEvent.click(await screen.findByRole("button", { name: /Ready promo/ }));
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
});

it("does not send the previous promo under a new id when the network is offline", async () => {
  const first = { id: "first", title: "First promo", text: "First {{invite_link}}", imageUrls: [], buttonRows: [], status: "active" };
  const second = { ...first, id: "second", title: "Second promo", text: "Second {{invite_link}}" };
  vi.spyOn(promosApi, "listPage").mockResolvedValue({ items: [first, second], pagination: { totalPages: 1 } } as never);
  vi.spyOn(promosApi, "get").mockImplementation(async (id) => (id === "first" ? first : second) as never);
  const pending = { id: "debt", side: "PARTNER", targetChannelId: "channel", placements: [], createdAt: "2029-01-01T00:00:00Z" } as CrossPromotionPendingPlacement;
  const submit = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, placeholderData: keepPreviousData } } });
  renderWithI18n(<QueryClientProvider client={client}><PendingPartnerModal plan={{ title: "VP" } as CrossPromotionPlan} pending={pending} channels={[]} onClose={vi.fn()} onSubmit={submit} /></QueryClientProvider>);
  try {
    await waitFor(() => expect(screen.getByRole("button", { name: "Choose a promo" })).toBeEnabled());
    await userEvent.click(screen.getByRole("button", { name: "Choose a promo" }));
    await userEvent.click(await screen.findByRole("button", { name: /First promo/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Choose an invite link" }));
    await userEvent.click(await screen.findByRole("option", { name: /Tracking link/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Add post" })).toBeEnabled());
    onlineManager.setOnline(false);
    await userEvent.click(screen.getByRole("button", { name: "Choose a promo" }));
    await userEvent.click(await screen.findByRole("button", { name: /Second promo/ }));
    expect(screen.getByRole("button", { name: "Add post" })).toBeDisabled();
    expect(submit).not.toHaveBeenCalled();
  } finally { onlineManager.setOnline(true); }
});

it("does not offer another channel's cached promos while the selected channel is offline", async () => {
  const promo = { id: "promo", title: "First channel promo", text: "Join {{invite_link}}", imageUrls: [], buttonRows: [], status: "active" };
  vi.spyOn(promosApi, "listPage").mockResolvedValue({ items: [promo], pagination: { totalPages: 1 } } as never);
  const pending = { id: "debt", side: "PARTNER", placements: [], createdAt: "2029-01-01T00:00:00Z" } as CrossPromotionPendingPlacement;
  const channels = [{ id: "channel", title: "First channel" }, { id: "b", title: "Second channel" }] as TelegramChannel[];
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, placeholderData: keepPreviousData } } });
  renderWithI18n(<QueryClientProvider client={client}><PendingPartnerModal plan={{ title: "VP" } as CrossPromotionPlan} pending={pending} channels={channels} onClose={vi.fn()} onSubmit={vi.fn()} /></QueryClientProvider>);
  try {
    await userEvent.click(screen.getByRole("button", { name: "Choose a channel" }));
    await userEvent.click(screen.getByRole("option", { name: /First channel/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Choose a promo" })).toBeEnabled());
    onlineManager.setOnline(false);
    await userEvent.click(screen.getByRole("button", { name: "Choose a channel" }));
    await userEvent.click(screen.getByRole("option", { name: /Second channel/ }));
    expect(screen.getByRole("button", { name: "Choose a promo" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Choose an invite link" }));
    expect(screen.queryByRole("option", { name: /Tracking link/ })).not.toBeInTheDocument();
  } finally { onlineManager.setOnline(true); }
});
