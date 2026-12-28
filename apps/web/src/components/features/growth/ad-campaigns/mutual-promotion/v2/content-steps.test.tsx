import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ComponentProps, type ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CrossPromotionPlan } from "@telegram-system/shared";
import { telegramAdSalesApi, telegramPublicationSchedulesApi, type Promo, type TelegramChannel, type TelegramInviteLinkOption } from "@/lib/api";
import { I18nProvider } from "@/providers/i18n-provider";
import { ToastProvider } from "@/providers/toast-provider";
import { emptyCrossPromotionPost } from "../../cross-promotion-plan-draft";
import { CreativeStep } from "./creative-step";
import { WizardPostComposer, type WizardBot } from "./post-dialogs";
import type { TargetSource } from "./target-source";
import { PostStep } from "./post-step";
import { WhoStep } from "./who-step";

const show = (node: ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>);
const channel = (id: string) => ({ id, title: `Channel ${id}` }) as TelegramChannel;
const channels = ["a", "b", "c"].map(channel);
const bot: WizardBot = { connected: true, importStatus: () => "idle", sendStatus: "idle", error: "", take: vi.fn(), cancel: vi.fn(), send: vi.fn() };
const source = (id: string): TargetSource => ({
  promos: [{ id: `p-${id}`, title: `Promo ${id}`, text: `Text ${id}` } as Promo, { id: `q-${id}`, title: `Second ${id}`, text: "More" } as Promo],
  promo: { id: `p-${id}`, title: `Promo ${id}`, text: `Text ${id}`, buttonRows: [] } as unknown as Promo,
  link: { id: `l-${id}`, name: `Link ${id}`, url: `https://t.me/+${id}` } as TelegramInviteLinkOption, loading: false, failed: false,
});
const plan = {
  id: "one", kind: "DIRECT_MUTUAL", status: "COMPLETED", scheduledAt: "2026-12-01T10:00:00.000Z", publisherChannelIds: ["a", "b", "c"],
  advertiser: { id: "crm", displayName: "Partner One", telegramUsername: "@partner_one", photoUrl: null }, publicationPost: {},
} as unknown as CrossPromotionPlan;

beforeEach(() => {
  vi.spyOn(telegramAdSalesApi, "searchAdvertisers").mockResolvedValue([]);
  vi.spyOn(telegramPublicationSchedulesApi, "occurrencesByChannels").mockResolvedValue({});
});
afterEach(() => { vi.restoreAllMocks(); });

const who = (props: Partial<ComponentProps<typeof WhoStep>> = {}) => {
  const spies = { onType: vi.fn(), onPick: vi.fn(), onRepeat: vi.fn() };
  show(<WhoStep contact="" advertiserId={null} plans={[plan]} channels={channels} {...spies} {...props} />);
  return spies;
};

it("offers the last promotion and known partners before anything is typed", async () => {
  const user = userEvent.setup(), spies = who();
  await user.click(screen.getByRole("button", { name: /Repeat the last promotion.*Partner One, Channel a, Channel b and 1 more/ }));
  expect(spies.onRepeat).toHaveBeenCalledWith(plan);
  await user.click(screen.getByRole("radio", { name: /Partner One/ }));
  expect(spies.onPick).toHaveBeenCalledWith(expect.objectContaining({ advertiserId: "crm", username: "@partner_one" }));
});

it("searches the CRM and explains what an unknown name needs", async () => {
  who({ contact: "No Name" });
  await waitFor(() => expect(telegramAdSalesApi.searchAdvertisers).toHaveBeenCalledWith({ q: "No Name", limit: 20 }));
  expect(await screen.findByText(/Add a new partner by @username/)).toBeVisible();
  expect(screen.queryByText(/Repeat the last/)).toBeNull();
});

const creative = (ids: string[], props: Partial<ComponentProps<typeof CreativeStep>> = {}) => {
  const spies = { onTarget: vi.fn(), onPromo: vi.fn(), onLater: vi.fn(), onOwn: vi.fn(), onOwnPost: vi.fn() };
  show(<CreativeStep targets={ids.map((id) => ({ telegramChannelId: id, promoId: `p-${id}`, inviteLinkId: `l-${id}` }))} channels={channels} publishers={[]}
    sources={Object.fromEntries(ids.map((id) => [id, source(id)]))} own={{ on: false, post: emptyCrossPromotionPost(), botTarget: "outbound" }}
    bot={bot} onePost={false} linkTitle={() => "Link"} {...spies} {...props} />);
  return spies;
};

it("chooses a ready post, the bot or later for one channel", async () => {
  const user = userEvent.setup(), spies = creative(["a"]);
  expect(screen.getByRole("radio", { name: "Promo a" })).toBeChecked();
  await user.click(screen.getByRole("radio", { name: "Second a" }));
  expect(spies.onPromo).toHaveBeenCalledWith("a", "q-a");
  await user.click(screen.getByRole("button", { name: "Decide later" }));
  expect(spies.onLater).toHaveBeenCalledWith("a");
  await user.click(screen.getByRole("button", { name: "From the bot" }));
  expect(bot.take).toHaveBeenCalledWith("outbound");
  expect(screen.getByText("https://t.me/+a")).toBeVisible();
});

it("folds three channels and names what is missing in a closed one", async () => {
  const user = userEvent.setup();
  creative(["a", "b", "c"], { sources: { a: source("a"), b: source("b"), c: { ...source("c"), link: undefined, promos: [] } } });
  expect(screen.getAllByRole("radiogroup")).toHaveLength(1);
  expect(screen.getByRole("button", { name: /Channel c choose a post\s*no link/ })).toBeVisible();
  await user.click(screen.getByRole("button", { name: /Channel b/ }));
  expect(within(screen.getByRole("radiogroup")).getByRole("radio", { name: "Promo b" })).toBeChecked();
});

it("asks for one post only when own channels are advertised together", () => {
  creative(["a", "b"], { onePost: true, publishers: [channel("x"), channel("y")] });
  expect(screen.getAllByRole("radiogroup")).toHaveLength(1);
  expect(screen.getAllByText("A separate link per channel")).toHaveLength(2);
});

it("shows and removes a separate link that is still sent after only its channel is left", async () => {
  const user = userEvent.setup(), own = { id: "own-x", url: "https://t.me/+own-x" };
  const spies = creative(["a"], { onePost: true, publishers: [channel("x")],
    targets: [{ telegramChannelId: "a", promoId: "p-a", inviteLinkId: "l-a", publisherInviteLinks: { x: own, gone: { id: "g", url: "https://t.me/+gone" } } }],
    sources: { a: { ...source("a"), promos: [{ id: "p-a", title: "Promo a", text: "Read {{invite_link}}" } as Promo] } } });
  const row = screen.getByRole("button", { name: /Channel x.*own-x.*Remove/ });
  expect(row).toBeVisible();
  expect(screen.getByRole("button", { name: /Link a.*not used/ })).toBeVisible();
  expect(screen.getByRole("radio", { name: "Promo a" })).toHaveTextContent("Read https://t.me/+own-x");
  await user.click(row);
  expect(spies.onTarget).toHaveBeenCalledWith("a", { publisherInviteLinks: { gone: { id: "g", url: "https://t.me/+gone" } } });
});


it("previews an imported post without an editor until Edit is pressed", async () => {
  function ImportedPost() {
    const [post, setPost] = useState({ ...emptyCrossPromotionPost(), text: "Imported text" });
    return <PostStep post={post} mode="bot" bot={bot} target="inbound" onMode={vi.fn()} onPost={setPost} />;
  }
  const user = userEvent.setup();
  show(
    <I18nProvider initialLocale="en">
      <ToastProvider>
        <ImportedPost />
      </ToastProvider>
    </I18nProvider>,
  );
  expect(screen.getByText("Imported text")).toBeVisible();
  expect(screen.getByRole("button", { name: "From the bot" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Send to me in the bot" })).toBeVisible();
  expect(screen.queryByPlaceholderText("Write or edit the Telegram post…")).not.toBeInTheDocument();
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  await user.click(screen.getByRole("button", { name: "Edit" }));
  const editor = screen.getByPlaceholderText("Write or edit the Telegram post…");
  await user.clear(editor);
  expect(editor).toBeVisible();
  expect(screen.queryByText("Choose files")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Add media" }));
  expect(screen.getByText("Choose files")).toBeVisible();
});

it("offers to edit existing media and focuses its controls", async () => {
  const user = userEvent.setup();
  show(<I18nProvider initialLocale="en"><ToastProvider>
    <WizardPostComposer post={{ ...emptyCrossPromotionPost(), imageUrls: ["https://example.test/image.jpg"] }} onChange={vi.fn()} />
  </ToastProvider></I18nProvider>);
  await user.click(screen.getByRole("button", { name: "Edit media" }));
  expect(screen.getByText("Choose files")).toBeVisible();
  expect(screen.getByRole("region", { name: /media/i })).toHaveFocus();
});
