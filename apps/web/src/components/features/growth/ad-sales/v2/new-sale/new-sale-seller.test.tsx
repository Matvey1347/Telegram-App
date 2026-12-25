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

const sam = { id: "member-1", isCurrentUser: true, user: { name: "Sam" } }, ann = { id: "member-2", isCurrentUser: false, user: { name: "Ann" } };
const seller = () => screen.getByRole("button", { name: "Sold by" });
function open() {
  const onSubmit = vi.fn().mockResolvedValue({ sale: {} });
  const view = renderWithI18n(<AppearanceProvider initialAppearance={{ design: "v2", theme: "light" }}><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AdSaleModal open onClose={vi.fn()} accounts={[{ id: "account-1", name: "Main", currency: "UAH", isActive: true }] as never} channels={[]} networks={[]} productsByChannelId={{}} defaultCurrency="UAH"
      workspaceTimezone="UTC" onLoadPublishedPosts={vi.fn()} onRequestQuotePreview={vi.fn()} onSearchAdvertisers={vi.fn().mockResolvedValue([])} onSubmit={onSubmit} />
  </QueryClientProvider></AppearanceProvider>);
  return { ...view, onSubmit };
}
async function chooseAnn(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(() => expect(seller()).toHaveTextContent("Sam"));
  await user.click(seller());
  await user.click(await screen.findByRole("option", { name: /Ann$/ }));
}
/** A sale of someone else's channel sold by Ann, left on its amount and opened again with another answer about the members. */
async function resumeAnnsSale(answerLater: () => void) {
  members.select.mockResolvedValue([sam, ann]);
  const user = userEvent.setup(), first = open();
  type(/Client/, "client@example.com");
  await user.click(screen.getByRole("button", { name: "What was sold" }));
  await user.click(await screen.findByRole("option", { name: "Someone else’s channel" }));
  await chooseAnn(user);
  press(/^Next/); type("Channel owner", "@publisher");
  press(/^Next/); type("Amount received", "125");
  first.unmount();
  answerLater();
  const view = open();
  fireEvent.click(await screen.findByRole("button", { name: /Continue draft/ }));
  await screen.findByRole("textbox", { name: "Channel owner" });
  press(/^Next/); press(/^Next/);
  return view;
}
const record = () => screen.getByRole("button", { name: "Record the sale" });

it("keeps the seller chosen by hand when the client is erased and the page is reloaded", async () => {
  members.select.mockResolvedValue([sam, ann]);
  const user = userEvent.setup(), first = open();
  type(/Client/, "client@example.com");
  await chooseAnn(user);
  type(/Client/, "");
  first.unmount();
  open();
  fireEvent.click(await screen.findByRole("button", { name: /Continue draft/ }));
  type(/Client/, "another@example.com");
  await waitFor(() => expect(seller()).toHaveTextContent("Ann"));
});

it("does not send a restored seller before their name is on the review", async () => {
  let answer!: (list: object[]) => void;
  const { onSubmit } = await resumeAnnsSale(() => members.select.mockReturnValue(new Promise(resolve => { answer = resolve; })));
  expect(screen.getByText("Sold by").parentElement).toHaveTextContent("Loading");
  expect(record()).toBeDisabled();
  await act(async () => { answer([sam, ann]); });
  await waitFor(() => expect(screen.getByText("Sold by").parentElement).toHaveTextContent("Ann"));
  press("Record the sale");
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  expect(onSubmit.mock.calls[0][0]).toMatchObject({ assignedMemberId: "member-2" });
});

it("explains that the restored seller has left the workspace and lets another one be chosen", async () => {
  const { onSubmit } = await resumeAnnsSale(() => members.select.mockResolvedValue([sam]));
  await waitFor(() => expect(screen.getByText("Sold by").parentElement).toHaveTextContent("No longer in the workspace"));
  press("Record the sale");
  expect(onSubmit).not.toHaveBeenCalled();
  expect(await screen.findByRole("alert")).toHaveTextContent("The chosen seller is no longer in the workspace");
  const user = userEvent.setup();
  await user.click(seller());
  await user.click(await screen.findByRole("option", { name: /Sam$/ }));
  expect(screen.queryByRole("alert")).toBeNull();
  press("Done"); press("Record the sale");
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  expect(onSubmit.mock.calls[0][0]).toMatchObject({ assignedMemberId: "member-1" });
});

it("says on the review that the seller's name could not be loaded and leaves the check to the server", async () => {
  const { onSubmit } = await resumeAnnsSale(() => members.select.mockRejectedValue(new Error("unavailable")));
  await waitFor(() => expect(screen.getByText("Sold by").parentElement).toHaveTextContent("Could not load the name"));
  press("Record the sale");
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  expect(onSubmit.mock.calls[0][0]).toMatchObject({ assignedMemberId: "member-2" });
});
