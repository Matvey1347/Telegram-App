import "@/components/ui/v2/dialog-test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { renderWithI18n } from "@/test/render-with-i18n";
import { AdSaleModal } from "../../ad-sale-modal";

const members = vi.hoisted(() => ({ select: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ad-sales/sales", useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "workspace-1", role: "owner" } }) }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/lib/api", async original => ({
  ...await original<typeof import("@/lib/api")>(), workspaceMembersApi: members,
  telegramAdSalesApi: { listAdvertisers: async () => ({ items: [] }), listProductsByChannels: async () => ({}) },
}));

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  localStorage.setItem("selected-workspace-id", "workspace-1");
  vi.useFakeTimers({ toFake: ["performance"] });
});
afterEach(() => { vi.useRealTimers(); });

/** The window ignores a second tap for 350 ms after a new question. */
const press = (name: string | RegExp) => { vi.advanceTimersByTime(400); fireEvent.click(screen.getByRole("button", { name })); vi.advanceTimersByTime(400); };
const type = (name: string | RegExp, value: string) => fireEvent.change(screen.getByRole("textbox", { name }), { target: { value } });

it("keeps the current user as the seller when the first question is left before the members are known", async () => {
  let answer!: (list: object[]) => void;
  members.select.mockReturnValue(new Promise(resolve => { answer = resolve; }));
  const user = userEvent.setup(), onSubmit = vi.fn().mockResolvedValue({ sale: {} });
  renderWithI18n(<AppearanceProvider initialAppearance={{ design: "v2", theme: "light" }}><QueryClientProvider client={new QueryClient()}>
    <AdSaleModal open onClose={vi.fn()} accounts={[{ id: "account-1", name: "Main", currency: "UAH", isActive: true }] as never} channels={[]} networks={[]}
      productsByChannelId={{}} defaultCurrency="UAH" workspaceTimezone="UTC" onLoadPublishedPosts={vi.fn()} onRequestQuotePreview={vi.fn()}
      onSearchAdvertisers={vi.fn().mockResolvedValue([])} onSubmit={onSubmit} />
  </QueryClientProvider></AppearanceProvider>);
  type(/Client/, "client@example.com");
  await user.click(screen.getByRole("button", { name: "What was sold" }));
  await user.click(await screen.findByRole("option", { name: "Someone else’s channel" }));
  press(/^Next/);
  await screen.findByRole("textbox", { name: "Channel owner" });
  await act(async () => { answer([{ id: "member-1", isCurrentUser: true, user: { name: "Sam" } }]); });
  type("Channel owner", "@publisher");
  press(/^Next/);
  type("Amount received", "125");
  press(/^Next/);
  press("Record the sale");
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  expect(onSubmit.mock.calls[0][0]).toMatchObject({ assignedMemberId: "member-1" });
});

it("lets the server choose the seller if members cannot be loaded", async () => {
  members.select.mockRejectedValue(new Error("unavailable"));
  const user = userEvent.setup(), onSubmit = vi.fn().mockResolvedValue({ sale: {} });
  renderWithI18n(<AppearanceProvider initialAppearance={{ design: "v2", theme: "light" }}><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AdSaleModal open onClose={vi.fn()} accounts={[{ id: "account-1", name: "Main", currency: "UAH", isActive: true }] as never} channels={[]} networks={[]} productsByChannelId={{}} defaultCurrency="UAH"
      workspaceTimezone="UTC" onLoadPublishedPosts={vi.fn()} onRequestQuotePreview={vi.fn()} onSearchAdvertisers={vi.fn().mockResolvedValue([])} onSubmit={onSubmit} />
  </QueryClientProvider></AppearanceProvider>);
  type(/Client/, "client@example.com");
  await user.click(screen.getByRole("button", { name: "What was sold" }));
  await user.click(await screen.findByRole("option", { name: "Someone else’s channel" }));
  press(/^Next/); type("Channel owner", "@publisher");
  press(/^Next/); type("Amount received", "125");
  press(/^Next/); press("Record the sale");
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  expect(onSubmit.mock.calls[0][0].assignedMemberId).toBeUndefined();
});

it("chooses the current seller after resuming a draft saved before members loaded", async () => {
  let answer!: (list: object[]) => void;
  members.select.mockReturnValue(new Promise(resolve => { answer = resolve; }));
  const render = () => renderWithI18n(<AppearanceProvider initialAppearance={{ design: "v2", theme: "light" }}><QueryClientProvider client={new QueryClient()}>
    <AdSaleModal open onClose={vi.fn()} accounts={[]} channels={[]} networks={[]} productsByChannelId={{}} defaultCurrency="UAH"
      workspaceTimezone="UTC" onLoadPublishedPosts={vi.fn()} onRequestQuotePreview={vi.fn()} onSearchAdvertisers={vi.fn().mockResolvedValue([])} onSubmit={vi.fn()} />
  </QueryClientProvider></AppearanceProvider>);
  const first = render();
  type(/Client/, "client@example.com");
  first.unmount();
  render();
  fireEvent.click(await screen.findByRole("button", { name: /Continue draft/ }));
  press("Back");
  await act(async () => { answer([{ id: "member-1", isCurrentUser: true, user: { name: "Sam" } }]); });
  await waitFor(() => expect(screen.getByRole("button", { name: "Sold by" })).toHaveTextContent("Sam"));
});
