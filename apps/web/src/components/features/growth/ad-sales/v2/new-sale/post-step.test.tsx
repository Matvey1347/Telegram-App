import "@/components/ui/v2/dialog-test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { titledPost } from "@/components/features/telegram/post-choice/post-value";
import type { PostChoiceBot } from "@/components/features/telegram/post-choice/use-post-choice-bot";
import { renderWithI18n } from "@/test/render-with-i18n";
import type { SalePlacementDraft } from "../../ad-sale-types";
import type { PlacementManagedPostDraft } from "../../placement-post/placement-post-composer";
import { isPostLink, postLinks, withPostLink } from "./post-link";
import { PostStep } from "./post-step";
import { restorePosts } from "./sale-post";
import { saleProblem } from "./sale-problems";
import type { NewSale } from "./shared";

const flows = vi.hoisted(() => ({ take: vi.fn(), cancel: vi.fn(), save: vi.fn(), list: vi.fn(), send: vi.fn() }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/components/features/telegram/telegram/telegram-text-editor", () => ({ TelegramTextEditor: ({ value, onChange }: { value: string; onChange: (text: string) => void }) =>
  <textarea aria-label="Text" value={value} onChange={event => onChange(event.target.value)} /> }));
vi.mock("@/components/features/telegram/telegram/telegram-post-media-upload", () => ({ TelegramPostMediaUpload: ({ onUploadingChange }: { onUploadingChange?: (active: boolean) => void }) =>
  <><button onClick={() => onUploadingChange?.(true)}>Start upload</button><button onClick={() => onUploadingChange?.(false)}>Finish upload</button></> }));
const creatives = [
  { id: "cr1", title: "Best one", text: "Join t.me/+old now", imageUrls: [], buttonRows: [[{ text: "Go", url: "https://t.me/+old" }]] },
  { id: "cr2", title: "Second one", text: "Second https://t.me/+second", imageUrls: [], buttonRows: [] },
  { id: "cr3", title: "Open place", text: "Go {{invite_link}}", imageUrls: [], buttonRows: [] }];
vi.mock("@/lib/api", async original => ({ ...await original<typeof import("@/lib/api")>(), promosApi: { listPage: async () => ({ items: creatives }) }, telegramAdSalesApi: { createAdvertiserLink: flows.save, listAdvertiserLinks: flows.list }, telegramSystemBotApi: { sendPostPreview: flows.send } }));

const written = (text: string) => ({ title: text, text, imageUrls: [], buttonRows: [] }) as PlacementManagedPostDraft;
const placement = (channelId: string, post: string | null, more: Partial<SalePlacementDraft> = {}) => ({ key: channelId, channelId, date: "2099-06-15", time: "12:00", timezone: "UTC",
  managedPostDraft: post && written(post), ...more }) as SalePlacementDraft;
const channels = [{ id: "c1", title: "City" }, { id: "c2", title: "News" }, { id: "c3", title: "Client channel" }] as never;
const bot = { connected: true, username: "bot", waitingFor: "", take: flows.take, cancel: flows.cancel, status: () => ({ state: "idle", failed: false, notListening: false }) } as PostChoiceBot;
const problem = () => screen.getByTestId("problem").textContent;
const state = () => screen.getByTestId("state").textContent;

function Step({ items, mode = "shared", leads = false, own, channelId }: { items: SalePlacementDraft[]; mode?: NewSale["postMode"]; leads?: boolean; own?: Record<string, string>; channelId?: string }) {
  const [placements, setPlacements] = useState(items), [postMode, setPostMode] = useState(mode);
  const [queries] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  const [clientLink, setClientLink] = useState(own && { advertiserId: "client-1", linkId: items[0].managedPostDraft && !Object.keys(own).length ? "" : "link-1", label: "Client", own, channelId });
  const sale = { draftId: "draft-a", clientLink, setClientLink, selectedAdvertiserId: own ? "client-1" : null, placements, setPlacements, postMode, setPostMode, leads, advertiserContact: "@client", effectiveChannelIds: items.map(item => item.channelId) } as unknown as NewSale;
  return <QueryClientProvider client={queries}>
    <output data-testid="channel">{clientLink?.channelId ?? ""}</output>
    <output data-testid="problem">{saleProblem(sale, "post")}</output>
    <output data-testid="state">{[postMode, ...placements.map(item => item.telegramPostId ?? item.managedPostDraft?.text ?? item.postSource ?? "empty")].join()}</output>
    <output data-testid="buttons">{placements[0].managedPostDraft?.buttonRows.flat().map(item => item.url).join()}</output>
    <PostStep sale={sale} bot={bot} channels={channels} workspaceId="workspace-1" onEdit={() => undefined} />
  </QueryClientProvider>;
}
const chooseCreative = async (name: string) => {
  fireEvent.click(screen.getByRole("radio", { name: /Saved creative/ }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Saved creative" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Saved creative" }));
  fireEvent.click(await screen.findByRole("option", { name }));
};
it.each(["bot", "write"] as const)("offers one full-width bot preview where a %s post is chosen", source => {
  renderWithI18n(<Step items={[placement("c1", "Post from the chosen source", { postSource: source })]} />);
  const send = screen.getByRole("button", { name: "Send to bot" });
  expect(send).toBeVisible();
  expect(send).toHaveClass("w-full");
  expect(screen.getAllByRole("button", { name: "Send to bot" })).toHaveLength(1);
});
it("sends the selected post with the placement link to the bot", async () => {
  flows.send.mockResolvedValue({ status: "SENT" });
  const post = { ...written("Join {{invite_link}}"), openLink: { link: "{{invite_link}}" }, buttonRows: [[{ text: "Join", url: "{{invite_link}}", style: "default" as const }]] };
  renderWithI18n(<Step items={[{ ...placement("c1", null, { inviteLinkUrl: "https://t.me/+client" }), managedPostDraft: post }]} />);
  fireEvent.click(screen.getByRole("button", { name: "Send to bot" }));
  await waitFor(() => expect(flows.send).toHaveBeenCalledWith(expect.objectContaining({ text: "Join https://t.me/+client", buttonRows: [[expect.objectContaining({ url: "https://t.me/+client" })]] })));
  expect(JSON.stringify(flows.send.mock.calls.at(-1)?.[0])).not.toContain("openLink");
});
it("warns when a long media caption may appear differently in the bot", () => {
  const post = { ...written("a".repeat(1025)), imageUrls: ["https://cdn.test/photo.jpg"] };
  renderWithI18n(<Step items={[{ ...placement("c1", null), managedPostDraft: post }]} />);
  expect(screen.getByText(/premium.*caption/i)).toBeVisible();
});
it("does not send an incomplete post while its media is uploading", () => {
  renderWithI18n(<Step items={[placement("c1", "Post")]} />);
  fireEvent.click(screen.getByRole("button", { name: "Edit media" }));
  fireEvent.click(screen.getByRole("button", { name: "Start upload" }));
  expect(screen.getByRole("button", { name: "Send to bot" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Finish upload" }));
  expect(screen.getByRole("button", { name: "Send to bot" })).toBeEnabled();
});
beforeEach(() => { flows.list.mockResolvedValue([{ id: "link-1", url: "t.me/+paid", channelId: "ch", channelName: "Client", channelPhotoUrl: "data:image/webp;base64,AA==", lastUsedAt: "2026-12-10T12:00:00Z" }, { id: "link-2", url: "t.me/+other", channelName: "Other" }]); vi.clearAllMocks(); localStorage.clear(); sessionStorage.clear(); vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }); });
it("offers an ordinary sale everything but the saved creatives, and one post for all the placements", () => {
  renderWithI18n(<Step items={[placement("c1", null), placement("c2", null)]} />);
  expect(screen.getAllByRole("radio").map(item => item.querySelector(".block")?.textContent)).toEqual(["From the bot", "Write here", "Add later", "No post"]);
  // Nothing is written down until something is chosen.
  expect(state()).toBe("shared,empty,empty");
  fireEvent.click(screen.getByRole("button", { name: "Get the post from the bot" }));
  expect(flows.take).toHaveBeenCalledExactlyOnceWith("all");
  fireEvent.click(screen.getByRole("radio", { name: /Write here/ }));
  fireEvent.change(screen.getByRole("textbox", { name: "Text" }), { target: { value: "New course" } });
  expect(state()).toBe("shared,New course,New course");
  fireEvent.click(screen.getByRole("radio", { name: /Add later/ }));
  expect(state()).toBe("shared,later,later");
  fireEvent.click(screen.getByRole("radio", { name: /Write here/ }));
  expect(state()).toBe("shared,New course,New course");
});

it("gives every placement an answer of its own, and says it in the list", () => {
  renderWithI18n(<Step items={[placement("c1", "first"), placement("c2", null)]} mode="individual" />);
  expect(screen.getByRole("button", { name: /News/ })).toHaveTextContent("Add later");
  fireEvent.click(screen.getByRole("button", { name: /News/ }));
  fireEvent.click(screen.getByRole("button", { name: "Get the post from the bot" }));
  expect(flows.take).toHaveBeenCalledExactlyOnceWith("c2");
  fireEvent.click(screen.getByRole("radio", { name: /No post/ }));
  expect(flows.cancel).toHaveBeenLastCalledWith("c2");
  expect(state()).toBe("individual,first,none");
  expect(screen.getByRole("button", { name: /News/ })).toHaveTextContent("No post");
  // One post for all again: the one that is written.
  fireEvent.click(screen.getByRole("switch", { name: "Separate post for each placement" }));
  expect(state()).toBe("shared,first,first");
});

it("keeps the post of a draft that used a removed way", () => {
  const aside = (text: string) => ({ draft: written(text), separate: false });
  const linked = restorePosts([placement("c1", null, { telegramPostId: "post-1", writtenPost: aside("mine") }), placement("c2", null, { writtenPost: aside("mine") })]);
  expect(linked).toMatchObject({ separate: true, placements: [{ telegramPostId: "post-1", managedPostDraft: null }, { managedPostDraft: { text: "mine" } }] });
  expect(restorePosts([placement("c1", null, { writtenPost: aside("mine") }), placement("c2", null, { writtenPost: aside("mine") })]))
    .toMatchObject({ separate: false, placements: [{ managedPostDraft: { text: "mine" } }, { managedPostDraft: { text: "mine" } }] });
  expect(restorePosts([placement("c1", "Go {{invite_link}}", { inviteLinkUrl: "https://t.me/+a" })]).placements[0].managedPostDraft?.text).toBe("Go https://t.me/+a");

  renderWithI18n(<Step items={[placement("c1", null, { telegramPostId: "post-1", writtenPost: aside("mine") })]} mode="individual" />);
  expect(screen.getByText("Published post")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  expect(state()).toBe("individual,mine");
  // A sale left without a post by the former switch has no post now either; what was written comes back by hand.
  const none = restorePosts([placement("c1", "kept"), placement("c2", null, { telegramPostId: "post-1" })], true).placements;
  expect(none).toMatchObject([{ postSource: "none", managedPostDraft: null, keptPosts: { bot: { draft: { text: "kept" } } } }, { postSource: "none", managedPostDraft: null, telegramPostId: null }]);
});

it("shows channel photos and initials in the group headers", async () => {
  renderWithI18n(<Step items={[placement("c1", "t.me/a")]} leads own={{}} />);
  const header = (await screen.findByText(/last used.*10 Dec/i)).closest("summary")!;
  expect(header.querySelector("img")).toHaveAttribute("src", "data:image/webp;base64,AA==");
  expect(screen.getByText("Other").closest("summary")).toHaveTextContent("O");
});

it("keeps space around the client-link section and its custom-link button", async () => {
  renderWithI18n(<Step items={[placement("c1", "t.me/a")]} leads own={{}} />);
  fireEvent.click(await screen.findByText(/last used.*10 Dec/i));
  fireEvent.click(screen.getByRole("radio", { name: /paid/ }));
  expect(screen.getByRole("button", { name: /enter.*link/i }).parentElement).toHaveClass("pt-3");
  expect(screen.getByRole("region", { name: "Client's link" }).parentElement).toHaveClass("pt-3");
});

it("keeps per-placement choices separate when the next post is entered", async () => {
  renderWithI18n(<Step items={[placement("c1", "t.me/a"), placement("c2", "t.me/b")]} mode="individual" leads own={{}} />);
  fireEvent.click(screen.getByRole("button", { name: /City/ }));
  fireEvent.click(await screen.findByText(/last used.*10 Dec/i));
  fireEvent.click(screen.getByRole("radio", { name: /paid/ }));
  expect(state()).toBe("individual,https://t.me/+paid,t.me/b");
  fireEvent.click(screen.getByRole("button", { name: /News/ }));
  fireEvent.click(await screen.findByText("Other"));
  fireEvent.click(screen.getByRole("radio", { name: /t.me\/\+other/ }));
  fireEvent.click(screen.getByRole("radio", { name: /Write here/ }));
  fireEvent.change(screen.getByRole("textbox", { name: "Text" }), { target: { value: "Join https://example.com or t.me/city" } });
  expect(state()).toBe("individual,https://t.me/+paid,Join https://t.me/+other or https://t.me/+other");
  expect(problem()).toBe("");
});

it("keeps a manual destination for a new buyer when replacing the post", async () => {
  renderWithI18n(<Step items={[placement("c1", "t.me/one")]} leads />);
  fireEvent.change(screen.getByRole("textbox", { name: /Link in the post/ }), { target: { value: "t.me/+manual" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  fireEvent.click(screen.getByRole("radio", { name: /Write here/ }));
  fireEvent.change(screen.getByRole("textbox", { name: "Text" }), { target: { value: "Next t.me/two" } });
  expect(state()).toBe("shared,Next https://t.me/+manual");
  await chooseCreative("Best one");
  expect(state()).toBe("shared,Join https://t.me/+manual now");
  expect(problem()).toBe("");
});

it("selects a saved link, changes every city button and offers manual mode", async () => {
  const post = { ...written("Join t.me/+old"), buttonRows: [[{ text: "Kyiv", url: "https://t.me/kyiv", style: "primary" as const }]] };
  renderWithI18n(<Step items={[placement("c1", null, { managedPostDraft: post })]} leads own={{}} />);
  fireEvent.click(await screen.findByText(/last used.*10 Dec/i));
  fireEvent.click(screen.getByRole("radio", { name: /paid/ }));
  expect(state()).toBe("shared,Join https://t.me/+paid");
  expect(screen.getByTestId("buttons")).toHaveTextContent("https://t.me/+paid");
  expect(screen.queryByRole("textbox", { name: /Link in the post/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Enter my own link" }));
  expect(screen.getByRole("textbox", { name: /Link in the post/ })).toBeVisible();
});

it("saves a first link on an empty client and replaces a public address", async () => {
  flows.list.mockResolvedValue([]);
  flows.save.mockResolvedValue({ id: "first", channelName: "First", url: "t.me/+new" });
  renderWithI18n(<Step items={[placement("c1", "t.me/city")]} leads own={{}} />);
  const field = await screen.findByRole("textbox", { name: /Link in the post/ });
  fireEvent.change(field, { target: { value: "t.me/+new" } });
  await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(state()).toBe("shared,https://t.me/+new"));
  expect(problem()).toBe("");
});

it("switches from a saved link to manual input and saves it to the buyer", async () => {
  flows.save.mockResolvedValue({ id: "third", channelName: "Third", url: "t.me/+new" });
  renderWithI18n(<Step items={[placement("c1", "t.me/+other and t.me/+guest")]} leads own={{}} />);
  fireEvent.click(await screen.findByText(/last used.*10 Dec/i));
  fireEvent.click(screen.getByRole("radio", { name: /paid/ }));
  fireEvent.click(screen.getByRole("button", { name: "Enter my own link" }));
  fireEvent.change(screen.getByRole("textbox", { name: /Link in the post/ }), { target: { value: "t.me/+new" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(state()).toBe("shared,https://t.me/+new and https://t.me/+new"));
  expect(flows.save).toHaveBeenCalledWith("client-1", expect.objectContaining({ url: "t.me/+new" }));
});

it.each(["t.me/+first t.me/+second", "t.me/+paid t.me/+other", "t.me/city t.me/news"])("replaces all addresses even if one already matches: %s", async text => {
  renderWithI18n(<Step items={[placement("c1", text)]} leads own={{}} />);
  expect(screen.queryByRole("button", { name: /Which link/ })).toBeNull();
  expect(screen.queryByText(/several links.*Edit/i)).toBeNull();
  fireEvent.click(await screen.findByText(/last used.*10 Dec/i));
  fireEvent.click(screen.getByRole("radio", { name: /paid/ }));
  expect(state()).toBe("shared,https://t.me/+paid https://t.me/+paid");
  expect(problem()).toBe("");
});

it("tells apart addresses that differ only by the last signs", () => {
  const promo = "https://t.me/shop?start=promo", other = `${promo}__`;
  const button = (url: string) => ({ text: "Go", url, style: "primary" as const });
  const post = { ...written(`Go ${promo} or ${other}, __${promo}__ and [here](${other})`), plainText: `Go ${promo} or ${other}, ${promo} and here`,
    formattedHtml: `<a href="${promo}">a</a><a href="${other}">b</a>`, buttonRows: [[button(promo), button(other)]] };
  expect(postLinks(post)).toEqual([promo, other]);
  expect(withPostLink(post, promo, "https://t.me/+new")).toMatchObject({ text: `Go https://t.me/+new or ${other}, __https://t.me/+new__ and [here](${other})`,
    plainText: `Go https://t.me/+new or ${other}, https://t.me/+new and here`, formattedHtml: `<a href="https://t.me/+new">a</a><a href="${other}">b</a>`,
    buttonRows: [[{ url: "https://t.me/+new" }, { url: other }]] });
  expect(withPostLink(post, other, "https://t.me/+new")).toMatchObject({ text: `Go ${promo} or https://t.me/+new, __${promo}__ and [here](https://t.me/+new)`,
    buttonRows: [[{ url: promo }, { url: "https://t.me/+new" }]] });
});

it.each([["shorter first", ["abc", "abc="]], ["longer first", ["abc=", "abc"]]])("keeps the signs an address may end with: %s", (_name, order) => {
  const [one, two] = order.map(code => `https://t.me/shop?start=${code}`), fresh = "https://t.me/+new";
  const make = (first: string, second: string) => ({ ...written(`Go ${first}, then ${second}. ~~${first}~~ ++${second}++`), title: "Shop", plainText: `Go ${first}, then ${second}.`,
    formattedHtml: `Go ${first}, then <a href="${second}">it</a> &quot;${second}&quot;.` });
  expect(postLinks(make(one, two))).toEqual([one, two]);
  expect(withPostLink(make(one, two), one, fresh)).toEqual(make(fresh, two));
  expect(withPostLink(make(one, two), two, fresh)).toEqual(make(one, fresh));
  expect(isPostLink(one) && isPostLink(two)).toBe(true);
});

it("changes the link in the text as the bot stores it, with a backslash before every special sign", () => {
  // The same as parseTelegramSystemBotForwardedContent gives for a post with bare links.
  const post = { ...written("__Join__ https\\://t.me/\\+old\\_one\\_\\_, partner https\\://t.me/part\\_ner."), plainText: "Join https://t.me/+old_one__, partner https://t.me/part_ner." };
  expect(postLinks(post)).toEqual(["https://t.me/+old_one__", "https://t.me/part_ner"]);
  expect(withPostLink(post, "https://t.me/+old_one__", "https://t.me/+new_x")).toMatchObject({
    text: "__Join__ https\\://t.me/\\+new\\_x, partner https\\://t.me/part\\_ner.", plainText: "Join https://t.me/+new_x, partner https://t.me/part_ner." });
  expect(withPostLink({ ...written("Go {{invite\\_link}}"), plainText: "Go {{invite_link}}" }, "{{invite_link}}", "https://t.me/+new")).toMatchObject({
    text: "Go https\\://t.me/\\+new", plainText: "Go https://t.me/+new" });
});

it("does not take a new post for a time that has passed, but keeps the one the sale has", () => {
  const { unmount } = renderWithI18n(<Step items={[placement("c1", null, { date: "2020-01-01" })]} />);
  expect(screen.getByText(/The time has passed/)).toBeVisible();
  expect(screen.queryByRole("button", { name: /bot/ })).toBeNull();
  unmount();
  renderWithI18n(<Step items={[placement("c1", "late", { date: "2020-01-01" })]} />);
  expect(screen.getByRole("button", { name: "Edit" })).toBeVisible();
});

it("asks of every placement of a sale written down afterwards whether another service has published its post", () => {
  const { unmount } = renderWithI18n(<Step items={[placement("c1", null, { date: "2020-01-01" }), placement("c2", null, { date: "2020-01-01" })]} />);
  const city = screen.getByRole("button", { name: /City/ }), news = screen.getByRole("button", { name: /News/ });
  expect(city).toHaveTextContent("Add later");
  fireEvent.click(city);
  expect(screen.getAllByRole("radio")).toHaveLength(2);
  expect(screen.getByRole("radio", { name: /Add later/ })).toBeChecked();
  fireEvent.click(screen.getByRole("radio", { name: /No post/ }));
  expect(city).toHaveTextContent("No post");
  expect(news).toHaveTextContent("Add later");
  expect(state()).toBe("individual,none,empty");
  fireEvent.click(screen.getByRole("radio", { name: /Add later/ }));
  expect(state()).toBe("individual,later,empty");
  unmount();
  renderWithI18n(<Step items={[placement("c1", null, { date: "2020-01-01" })]} />);
  fireEvent.click(screen.getByRole("radio", { name: /No post/ }));
  expect(state()).toBe("shared,none");
});

it("gives up the post still on its way from the bot when another choice is made", async () => {
  renderWithI18n(<Step items={[placement("c1", null), placement("c2", null)]} leads />);
  await chooseCreative("Best one");
  expect(flows.cancel.mock.calls).toEqual([["all"], ["all"]]);
  fireEvent.click(screen.getByRole("switch", { name: "Separate post for each placement" }));
  expect(flows.cancel).toHaveBeenLastCalledWith();
});

it("does not go on with a link that was typed but not accepted, until it is right or the previous one is kept", () => {
  renderWithI18n(<Step items={[placement("c1", "Go https://t.me/+own"), placement("c2", "Go https://t.me/+own")]} leads />);
  const type = (value: string) => {
    fireEvent.change(screen.getByRole("textbox", { name: /Link in the post/ }), { target: { value } });
    fireEvent.blur(screen.getByRole("textbox", { name: /Link in the post/ }));
  };
  for (const value of ["https://example.com/client", ""]) {
    type(value);
    expect(problem()).toBe("newSale.problem.linkOpen");
    expect(screen.getByRole("alert")).toHaveTextContent(/is needed/);
  }
  type("https://example.com/client");
  // It is not lost, and not forgiven, by hiding the field: separate posts, then no post and back.
  fireEvent.click(screen.getByRole("switch", { name: "Separate post for each placement" }));
  expect(problem()).toBe("newSale.problem.linkOpen");
  fireEvent.click(screen.getByRole("switch", { name: "Separate post for each placement" }));
  fireEvent.click(screen.getByRole("radio", { name: /No post/ }));
  expect(problem()).toBe("");
  fireEvent.click(screen.getByRole("radio", { name: /From the bot/ }));
  expect(problem()).toBe("newSale.problem.linkOpen");
  expect(screen.getByRole("textbox", { name: /Link in the post/ })).toHaveValue("https://example.com/client");
  fireEvent.click(screen.getByRole("button", { name: "Keep the previous link" }));
  expect(problem()).toBe("");
  expect(state()).toBe("shared,Go https://t.me/+own,Go https://t.me/+own");
  const link = screen.getByRole("textbox", { name: /Link in the post/ });
  act(() => link.focus());
  fireEvent.change(link, { target: { value: "t.me/+client" } });
  expect(problem()).toBe("newSale.problem.linkOpen");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(problem()).toBe("");
  expect(state()).toBe("shared,Go https://t.me/+client,Go https://t.me/+client");
});

it("does not fill a new creative with the link of the client from an old draft", async () => {
  const kept = restorePosts([placement("c1", "Go {{invite_link}}", { inviteLinkUrl: "https://t.me/+previous" })]).placements;
  expect(kept[0]).toMatchObject({ inviteLinkUrl: "", managedPostDraft: { text: "Go https://t.me/+previous" } });
  renderWithI18n(<Step items={kept} leads />);
  await chooseCreative("Open place");
  expect(state()).toBe("shared,Go {{invite_link}}");
  expect(problem()).toBe("newSale.problem.link");
});

it("fills a creative of a leads deal with the link the client gave, also after the post is edited or another source is looked at", async () => {
  renderWithI18n(<Step items={[placement("c1", null)]} leads own={{}} />);
  await chooseCreative("Best one");
  expect(state()).toBe("shared,Join https://t.me/+paid now");
  expect(screen.getByTestId("buttons")).toHaveTextContent("https://t.me/+paid");
  expect(problem()).toBe("");
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Text" }), { target: { value: "Come https://t.me/+wrong" } });
  // The button still leads to the client.
  expect(problem()).toBe("");
  fireEvent.click(screen.getByRole("radio", { name: /Write here/ }));
  fireEvent.click(screen.getByRole("radio", { name: /Saved creative/ }));
  expect(screen.getByRole("button", { name: "Saved creative" })).toHaveTextContent("Best one");
  expect(state()).toBe("shared,Come https://t.me/+wrong");
});

it("copies a creative for every placement by its own link, and none into a post they share", async () => {
  renderWithI18n(<Step items={[placement("c1", null), placement("c2", null)]} leads own={{ c2: "link-2" }} />);
  fireEvent.click(screen.getByRole("radio", { name: /Saved creative/ }));
  expect(screen.getByRole("alert")).toHaveTextContent("Turn on separate posts");
  fireEvent.click(screen.getByRole("switch", { name: "Separate post for each placement" }));
  fireEvent.click(screen.getByRole("button", { name: /News/ }));
  await chooseCreative("Second one");
  expect(state()).toBe("individual,creative,Second https://t.me/+other");
  expect(problem()).toBe("");
  // One post for both again: it cannot lead to both links.
  fireEvent.click(screen.getByRole("switch", { name: "Separate post for each placement" }));
  expect(problem()).toBe("newSale.creativeMixedLinks");
});


it("keeps the channel chosen for pricing when changing the post link", async () => {
  renderWithI18n(<Step items={[placement("c1", "t.me/a")]} leads own={{}} channelId="priced-channel" />);
  fireEvent.click(await screen.findByText(/last used.*10 Dec/i));
  fireEvent.click(screen.getByRole("radio", { name: /paid/ }));
  expect(screen.getByTestId("channel")).toHaveTextContent("priced-channel");
});
