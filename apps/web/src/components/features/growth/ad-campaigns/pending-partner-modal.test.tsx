import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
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

it("adds the selected promo with its tracking link to the partner debt", async () => {
  const promo = { id: "promo", title: "Ready promo", text: "Join {{invite_link}}", imageUrls: [], buttonRows: [], status: "active" };
  vi.spyOn(promosApi, "listPage").mockResolvedValue({ items: [promo], pagination: { totalPages: 1 } } as never);
  vi.spyOn(promosApi, "get").mockResolvedValue(promo as never);
  const pending = { id: "debt", side: "PARTNER", targetChannelId: "channel", placements: [], createdAt: "2029-01-01T00:00:00Z" } as CrossPromotionPendingPlacement;
  const plan = { title: "VP" } as CrossPromotionPlan;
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
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ target: { telegramChannelId: "channel", promoId: "promo", inviteLinkId: "link" }, placements: [], post: expect.objectContaining({ text: "Join https://t.me/+example" }) }));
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
