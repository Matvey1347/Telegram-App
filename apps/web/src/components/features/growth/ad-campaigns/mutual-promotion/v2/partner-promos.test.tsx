import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, expect, it, vi } from "vitest";
import "@/components/ui/v2/dialog-test";
import type { Promo, TelegramChannel, TelegramInviteLinkOption } from "@/lib/api";
import { renderWithI18n } from "@/test/render-with-i18n";
import { emptyCrossPromotionPost } from "../../cross-promotion-plan-draft";
import { PartnerPromosStep } from "./partner-promos-step";
import type { PostChoiceBot } from "@/components/features/telegram/post-choice/use-post-choice-bot";
import type { TargetSource } from "./target-source";

vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
const channels = ["a", "b", "c"].map((id) => ({ id, title: `Channel ${id}` }) as TelegramChannel);
const bot: PostChoiceBot = { connected: true, username: "sys_bot", waitingFor: "", take: vi.fn(), cancel: vi.fn(), status: () => ({ state: "idle", failed: false, notListening: false }) };
const source = (id: string): TargetSource => ({
  promos: [{ id: `p-${id}`, title: `Promo ${id}`, text: `Text ${id}`, previewImageUrl: "https://example.test/big.jpg", iconPresentation: { type: "unicode", value: "🌴" } } as unknown as Promo,
    { id: `q-${id}`, title: `Second ${id}`, text: "More" } as Promo],
  link: { id: `l-${id}`, name: `Link ${id}`, url: `https://t.me/+${id}` } as TelegramInviteLinkOption, loading: false, failed: false,
});
afterEach(() => { vi.restoreAllMocks(); });

function show(ids: string[], props: Partial<ComponentProps<typeof PartnerPromosStep>> = {}) {
  const spies = { onAdd: vi.fn(), onRemove: vi.fn(), onTarget: vi.fn(), onPromo: vi.fn(), onLater: vi.fn(), onOwn: vi.fn(), onOwnPost: vi.fn() };
  renderWithI18n(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <PartnerPromosStep targets={ids.map((id) => ({ telegramChannelId: id, promoId: `p-${id}`, inviteLinkId: `l-${id}` }))} channels={channels}
      sources={Object.fromEntries(channels.map(({ id }) => [id, source(id)]))} own={{ on: false, value: { source: "bot", draft: null } }}
      bot={bot} linkTitle={() => "Link"} {...spies} {...props} />
  </QueryClientProvider>);
  return spies;
}

it("starts empty and adds one promo: a channel, then a ready promo as a plain row", async () => {
  const user = userEvent.setup(), spies = show([]);
  expect(screen.queryByText("Channel a")).toBeNull();
  expect(screen.queryByRole("button", { name: /A new link for every channel/ })).toBeNull();
  await user.click(screen.getByRole("button", { name: /Add a promo/ }));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Channel b" }));
  expect(spies.onAdd).toHaveBeenCalledWith("b");
  // The post of the new promo is asked right away: write one or take a ready promo.
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByRole("button", { name: /Create a post/ })).toBeVisible();
  const promo = within(dialog).getByRole("radio", { name: "Promo b" });
  expect(promo).toHaveTextContent("🌴");
  expect(dialog.querySelector("img")).toBeNull();
  await user.click(promo);
  expect(spies.onPromo).toHaveBeenCalledWith("b", "p-b");
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("writes an own post instead of a promo", async () => {
  const user = userEvent.setup(), spies = show(["a"]);
  await user.click(screen.getByRole("button", { name: /Promo a.*Change/ }));
  await user.click(screen.getByRole("button", { name: /Create a post/ }));
  expect(screen.getByRole("dialog", { name: "Own post" })).toBeVisible();
  // Nothing written yet: going back keeps the promos already chosen.
  await user.click(screen.getByRole("button", { name: "Back" }));
  expect(spies.onOwn).not.toHaveBeenCalled();
});

it("takes the own post once it is written and confirmed", async () => {
  const user = userEvent.setup(), written = { ...emptyCrossPromotionPost(), text: "Mine" };
  const spies = show(["a"], { own: { on: false, value: { source: "write", draft: written } } });
  await user.click(screen.getByRole("button", { name: /Promo a.*Change/ }));
  await user.click(screen.getByRole("button", { name: /Create a post/ }));
  await user.click(screen.getByRole("button", { name: "Done" }));
  expect(spies.onOwn).toHaveBeenCalledOnce();
});

it("lists the added promos with their links and never offers a channel twice", async () => {
  const user = userEvent.setup(), spies = show(["a", "b"]);
  expect(screen.getByRole("button", { name: /Link a.*https:\/\/t\.me\/\+a.*Change/ })).toBeVisible();
  expect(screen.getByRole("button", { name: "A new link for every channel: 2" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Remove: Channel a" }));
  expect(spies.onRemove).toHaveBeenCalledWith("a");
  await user.click(screen.getByRole("button", { name: /Add a promo/ }));
  expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Channel c" })).toBeVisible();
  expect(within(screen.getByRole("dialog")).queryByRole("button", { name: "Channel a" })).toBeNull();
});

it("hides the link for every channel while there is one promo", () => {
  show(["a"]);
  expect(screen.queryByRole("button", { name: /A new link for every channel/ })).toBeNull();
});
