import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ComponentProps } from "react";
import { afterEach, expect, it, vi } from "vitest";
import "@/components/ui/v2/dialog-test";
import type { Promo, TelegramChannel, TelegramInviteLinkOption } from "@/lib/api";
import { renderWithI18n } from "@/test/render-with-i18n";
import { emptyCrossPromotionPost } from "../../cross-promotion-plan-draft";
import { PartnerPromosStep } from "./partner-promos-step";
import type { PostChoiceBot } from "@/components/features/telegram/post-choice/use-post-choice-bot";
import type { TargetSource } from "./target-source";

vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
const media = vi.hoisted(() => ({ upload: vi.fn() }));
vi.mock("@/lib/api", async (original) => ({
  ...await original<object>(), telegramChannelsApi: { uploadManagedPostMedia: media.upload },
}));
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
  expect(spies.onAdd).toHaveBeenCalledWith("b", expect.any(String));
  const rowId = spies.onAdd.mock.calls[0][1];
  // The post of the new promo is asked right away: write one or take a ready promo.
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByRole("button", { name: /Create a post/ })).toBeVisible();
  const promo = within(dialog).getByRole("radio", { name: "Promo b" });
  expect(promo).toHaveTextContent("🌴");
  expect(dialog.querySelector("img")).toBeNull();
  await user.click(promo);
  expect(spies.onPromo).toHaveBeenCalledWith(rowId, "p-b");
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

it("offers an already selected channel when adding another promo", async () => {
  const user = userEvent.setup(), spies = show(["a", "b"]);
  expect(screen.getByRole("button", { name: /Link a.*https:\/\/t\.me\/\+a.*Change/ })).toBeVisible();
  expect(screen.getByRole("button", { name: "A new link for every channel: 2" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Remove: Channel a" }));
  expect(spies.onRemove).toHaveBeenCalledWith("a");
  await user.click(screen.getByRole("button", { name: /Add a promo/ }));
  expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Channel c" })).toBeVisible();
  expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Channel a" })).toBeVisible();
});

it("hides the link for every channel while there is one promo", () => {
  show(["a"]);
  expect(screen.queryByRole("button", { name: /A new link for every channel/ })).toBeNull();
});

it("keeps repeated channel promos independent when removing a row", async () => {
  const user = userEvent.setup();
  const spies = show([], {
    targets: [
      { clientId: "first", telegramChannelId: "a", promoId: "p-a", inviteLinkId: "l-a" },
      { clientId: "second", telegramChannelId: "a", promoId: "q-a", inviteLinkId: "l-b" },
    ],
    sources: { first: source("a"), second: { ...source("a"), link: source("b").link } },
  });
  expect(screen.getByRole("button", { name: /Promo a.*Change/ })).toBeVisible();
  expect(screen.getByRole("button", { name: /Second a.*Change/ })).toBeVisible();
  expect(screen.getByRole("button", { name: /Link b.*Change/ })).toBeVisible();
  await user.click(screen.getByRole("button", { name: /Second a.*Change/ }));
  await user.click(screen.getByRole("radio", { name: "Promo a" }));
  expect(spies.onPromo).toHaveBeenCalledWith("second", "p-a");
  await user.click(screen.getAllByRole("button", { name: "Remove: Channel a" })[1]);
  expect(spies.onRemove).toHaveBeenCalledWith("second");
});

it("writes a separate custom post for the chosen repeated row", async () => {
  const user = userEvent.setup(), onCustom = vi.fn();
  show([], {
    onCustom,
    targets: [
      { clientId: "first", telegramChannelId: "a", promoId: "p-a", inviteLinkId: "l-a" },
      { clientId: "second", telegramChannelId: "a", promoId: "q-a", inviteLinkId: "l-b" },
    ],
    sources: { first: source("a"), second: source("a") },
  });
  await user.click(screen.getByRole("button", { name: /Second a.*Change/ }));
  await user.click(screen.getByRole("button", { name: /Create a post/ }));
  await user.click(screen.getByRole("radio", { name: /Write here/ }));
  await user.type(screen.getByPlaceholderText("Post text"), "Second creative");
  await user.click(screen.getByRole("button", { name: "Done" }));
  expect(onCustom).toHaveBeenCalledWith("second", expect.objectContaining({ text: "Second creative" }));
});

it("keeps bot media when editing an imported post", async () => {
  const user = userEvent.setup(), onCustom = vi.fn();
  const imported = { ...emptyCrossPromotionPost(), text: "From bot", imageUrls: ["https://example.test/photo.jpg"] };
  const replacement = { ...emptyCrossPromotionPost(), text: "Another bot post", imageUrls: ["https://example.test/other.jpg"] };
  function Example() {
    const [post, setPost] = useState<typeof imported>();
    return <><button onClick={() => setPost(imported)}>Receive post</button><button onClick={() => setPost(replacement)}>Receive another</button>
      <PartnerPromosStep targets={[{ clientId: "row", telegramChannelId: "a", promoId: null, inviteLinkId: "l-a", customPost: post }]}
        channels={channels} sources={{ row: source("a") }} own={{ on: false, value: { source: "bot", draft: null } }} bot={bot}
        linkTitle={() => "Link"} onAdd={vi.fn()} onRemove={vi.fn()} onTarget={vi.fn()} onPromo={vi.fn()} onLater={vi.fn()}
        onOwn={vi.fn()} onOwnPost={vi.fn()} onCustom={onCustom} /></>;
  }
  renderWithI18n(<QueryClientProvider client={new QueryClient()}><Example /></QueryClientProvider>);
  await user.click(screen.getByRole("button", { name: /No post chosen.*Change/ }));
  await user.click(screen.getByRole("button", { name: /Create a post/ }));
  fireEvent.click(screen.getByRole("button", { name: "Receive post" }));
  await user.click(await screen.findByRole("button", { name: "Edit" }));
  await user.type(screen.getByPlaceholderText("Post text"), "!");
  expect(screen.getByRole("dialog", { name: "Own post" }).querySelector('img[src="https://example.test/photo.jpg"]')).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Receive another" }));
  await waitFor(() => expect(screen.getByPlaceholderText("Post text")).toHaveValue("Another bot post"));
  await user.click(screen.getAllByRole("button", { name: "Done" }).at(-1)!);
  expect(onCustom).toHaveBeenCalledWith("row", expect.objectContaining({ text: "Another bot post", imageUrls: ["https://example.test/other.jpg"] }));
});

it("waits for media upload and keeps text edited while it is running", async () => {
  const user = userEvent.setup(), onCustom = vi.fn();
  let finish!: (item: { kind: "PHOTO"; url: string }) => void;
  media.upload.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const imported = { ...emptyCrossPromotionPost(), text: "From bot", imageUrls: ["https://example.test/old.jpg"] };
  function Example() {
    const [post, setPost] = useState<typeof imported>();
    return <><button onClick={() => setPost(imported)}>Receive post</button>
      <PartnerPromosStep targets={[{ clientId: "row", telegramChannelId: "a", promoId: null, inviteLinkId: "l-a", customPost: post }]}
        channels={channels} sources={{ row: source("a") }} own={{ on: false, value: { source: "bot", draft: null } }} bot={bot}
        linkTitle={() => "Link"} onAdd={vi.fn()} onRemove={vi.fn()} onTarget={vi.fn()} onPromo={vi.fn()} onLater={vi.fn()}
        onOwn={vi.fn()} onOwnPost={vi.fn()} onCustom={onCustom} /></>;
  }
  renderWithI18n(<QueryClientProvider client={new QueryClient()}><Example /></QueryClientProvider>);
  await user.click(screen.getByRole("button", { name: /No post chosen.*Change/ }));
  await user.click(screen.getByRole("button", { name: /Create a post/ }));
  fireEvent.click(screen.getByRole("button", { name: "Receive post" }));
  await user.click(await screen.findByRole("button", { name: "Edit" }));
  await user.click(screen.getByRole("button", { name: "Edit media" }));
  const fileInputs = screen.getByRole("dialog", { name: "Own post" }).querySelectorAll('input[type="file"]');
  fireEvent.change(fileInputs[fileInputs.length - 1], { target: { files: [new File(["x"], "new.png", { type: "image/png" })] } });
  await waitFor(() => expect(media.upload).toHaveBeenCalledOnce());
  await waitFor(() => expect(screen.getAllByRole("button", { name: "Done" }).at(-1)).toBeDisabled());
  await user.clear(screen.getByPlaceholderText("Post text"));
  await user.type(screen.getByPlaceholderText("Post text"), "Edited during upload");
  await act(async () => finish({ kind: "PHOTO", url: "https://example.test/new.png" }));
  expect(screen.getByPlaceholderText("Post text")).toHaveValue("Edited during upload");
  await user.click(screen.getAllByRole("button", { name: "Done" }).at(-1)!);
  expect(onCustom).toHaveBeenCalledWith("row", expect.objectContaining({ text: "Edited during upload", imageUrls: expect.arrayContaining(["https://example.test/new.png"]) }));
});
