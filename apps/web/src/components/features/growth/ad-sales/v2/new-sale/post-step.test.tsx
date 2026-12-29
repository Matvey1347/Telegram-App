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

const flows = vi.hoisted(() => ({ take: vi.fn(), cancel: vi.fn(), createInviteLink: vi.fn() }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/components/features/telegram/telegram/telegram-text-editor", () => ({ TelegramTextEditor: ({ value, onChange }: { value: string; onChange: (text: string) => void }) =>
  <textarea aria-label="Text" value={value} onChange={event => onChange(event.target.value)} /> }));
const creatives = [
  { id: "cr1", title: "Best one", text: "Join t.me/+old now", imageUrls: [], buttonRows: [[{ text: "Go", url: "https://t.me/+old" }]] },
  { id: "cr2", title: "Second one", text: "Second https://t.me/+second", imageUrls: [], buttonRows: [] },
  { id: "cr3", title: "Open place", text: "Go {{invite_link}}", imageUrls: [], buttonRows: [] }];
vi.mock("@/lib/api", async original => ({ ...await original<typeof import("@/lib/api")>(), telegramChannelsApi: { createInviteLink: flows.createInviteLink, inviteLinkAccounts: async () => [{ sourceId: "system-bot-production", displayName: "Nexeloq", role: "ADMIN", canCreate: true }] },
  promosApi: { listPage: async () => ({ items: creatives }) }, telegramAdSalesApi: { listAdvertiserLinks: async () => [{ id: "link-1", url: "t.me/+paid", channelName: "Client" }, { id: "link-2", url: "t.me/+other", channelName: "Other" }] } }));

const written = (text: string) => ({ title: text, text, imageUrls: [], buttonRows: [] }) as PlacementManagedPostDraft;
const placement = (channelId: string, post: string | null, more: Partial<SalePlacementDraft> = {}) => ({ key: channelId, channelId, date: "2099-06-15", time: "12:00", timezone: "UTC",
  managedPostDraft: post && written(post), ...more }) as SalePlacementDraft;
const channels = [{ id: "c1", title: "City" }, { id: "c2", title: "News" }, { id: "c3", title: "Client channel" }] as never;
const bot = { connected: true, username: "bot", waitingFor: "", take: flows.take, cancel: flows.cancel, status: () => ({ state: "idle", failed: false, notListening: false }) } as PostChoiceBot;
const problem = () => screen.getByTestId("problem").textContent;
const state = () => screen.getByTestId("state").textContent;

function Step({ items, mode = "shared", leads = false, own }: { items: SalePlacementDraft[]; mode?: NewSale["postMode"]; leads?: boolean; own?: Record<string, string> }) {
  const [placements, setPlacements] = useState(items), [postMode, setPostMode] = useState(mode);
  const [queries] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  const clientLink = own && { advertiserId: "client-1", linkId: "link-1", label: "Client", own };
  const sale = { draftId: "draft-a", clientLink, selectedAdvertiserId: own ? "client-1" : null, placements, setPlacements, postMode, setPostMode, leads, advertiserContact: "@client", effectiveChannelIds: items.map(item => item.channelId) } as unknown as NewSale;
  return <QueryClientProvider client={queries}>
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
beforeEach(() => { vi.clearAllMocks(); localStorage.clear(); sessionStorage.clear(); vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }); });
const createLink = async () => {
  const button = await screen.findByRole("button", { name: "Create and select" });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
};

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

it("creates through Nexeloq on request and puts the link into a saved creative", async () => {
  flows.createInviteLink.mockResolvedValue({ url: "https://t.me/+ours" });
  renderWithI18n(<Step items={[placement("c1", null)]} leads />);
  expect(screen.getAllByRole("radio").map(item => item.textContent)).toContainEqual(expect.stringContaining("Saved creative"));
  await chooseCreative("Best one");
  const link = screen.getByRole("textbox", { name: /Link in the post/ });
  expect(link).toHaveValue("https://t.me/+old");
  fireEvent.change(link, { target: { value: "t.me/+client" } });
  fireEvent.blur(link);
  expect(state()).toBe("shared,Join https://t.me/+client now");
  fireEvent.click(screen.getByRole("button", { name: "Where the ad leads" }));
  expect(screen.queryByRole("option", { name: /City/ })).toBeNull();
  fireEvent.click(await screen.findByRole("option", { name: /Client channel/ }));
  expect(flows.createInviteLink).not.toHaveBeenCalled();
  await createLink();
  await waitFor(() => expect(state()).toBe("shared,Join https://t.me/+ours now"));
  expect(screen.getByTestId("buttons")).toHaveTextContent("https://t.me/+ours");
  expect(flows.createInviteLink).toHaveBeenCalledExactlyOnceWith("c3", { title: "@client 2099-06-15", requestNeeded: true, mtprotoAccountId: "system-bot-production" });
});

it("accepts a new client link before choosing which of several post links to replace", async () => {
  renderWithI18n(<Step items={[placement("c1", "Visit https://t.me/one and https://t.me/two")]} leads />);
  const field = screen.getByRole("textbox", { name: /Link in the post/ });
  fireEvent.change(field, { target: { value: "t.me/newclient" } });
  fireEvent.blur(field);
  expect(state()).toContain("https://t.me/one and https://t.me/two");
  expect(problem()).toBe("newSale.problem.linkOpen");
  fireEvent.click(screen.getByRole("button", { name: /Which link leads to the client/ }));
  fireEvent.click(await screen.findByRole("option", { name: "https://t.me/two" }));
  expect(state()).toContain("https://t.me/one and https://t.me/newclient");
  expect(problem()).toBe("");
});

it("keeps the unfinished new link if the post is edited down to one link", () => {
  renderWithI18n(<Step items={[placement("c1", "Visit https://t.me/one and https://t.me/two")]} leads />);
  fireEvent.change(screen.getByRole("textbox", { name: /Link in the post/ }), { target: { value: "t.me/newclient" } });
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Text" }), { target: { value: "Visit https://t.me/one" } });
  expect(problem()).toBe("newSale.problem.linkOpen");
});

it("changes only the link of the client and names the post by its first line", () => {
  const text = (link: string) => `[Join](${link}) and __${link}__, https://t.me/client/5. https://not.me/client, https://example.com/?to=https://t.me/client, not.t.me/client`;
  const post = { ...written(text("https://t.me/client")), formattedHtml: '<a href="https://t.me/client">x</a><a href="https://not.me/client">y</a>',
    buttonRows: [[{ text: "Site", url: "https://not.me/client", style: "primary" as const }, { text: "Go", url: "T.me/client", style: "primary" as const }]] };
  expect(postLinks(post)).toEqual(["https://t.me/client", "https://t.me/client/5"]);
  expect(withPostLink(post, "https://t.me/client", "https://t.me/+new")).toMatchObject({ text: text("https://t.me/+new"),
    formattedHtml: '<a href="https://t.me/+new">x</a><a href="https://not.me/client">y</a>',
    buttonRows: [[{ url: "https://not.me/client" }, { url: "https://t.me/+new" }]] });
  expect(titledPost(written("\n**Big sale**\nmore")).title).toBe("Big sale");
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

it("never puts a late link into another post, and uses it when it is asked for again", async () => {
  let answer!: (link: { url: string }) => void;
  flows.createInviteLink.mockReturnValue(new Promise(resolve => { answer = resolve; }));
  renderWithI18n(<Step items={[placement("c1", null)]} leads />);
  await chooseCreative("Best one");
  const lead = async () => { fireEvent.click(screen.getByRole("button", { name: "Where the ad leads" })); fireEvent.click(await screen.findByRole("option", { name: /Client channel/ })); };
  await lead();
  await createLink();
  await chooseCreative("Second one");
  await act(async () => answer({ url: "https://t.me/+ours" }));
  expect(state()).toBe("shared,Second https://t.me/+second");
  expect(screen.getByRole("textbox", { name: /Link in the post/ })).toHaveValue("https://t.me/+second");
  await lead();
  expect(state()).toBe("shared,Second https://t.me/+ours");
  expect(flows.createInviteLink).toHaveBeenCalledOnce();
});

it("gives up the awaited post when a channel link is asked for, but not when that link comes", async () => {
  let answer!: (link: { url: string }) => void;
  flows.createInviteLink.mockReturnValue(new Promise(resolve => { answer = resolve; }));
  renderWithI18n(<Step items={[placement("c1", "Go https://t.me/+own")]} leads />);
  fireEvent.click(screen.getByRole("button", { name: "Where the ad leads" }));
  fireEvent.click(await screen.findByRole("option", { name: /Client channel/ }));
  await createLink();
  expect(flows.cancel).toHaveBeenCalledOnce();
  // Asked for after the link, so it is the last choice and the link must not end the wait.
  fireEvent.click(screen.getByRole("button", { name: "Get another post" }));
  await act(async () => answer({ url: "https://t.me/+ours" }));
  expect(state()).toBe("shared,Go https://t.me/+ours");
  expect(flows.cancel).toHaveBeenCalledOnce();
});

it("forgets a link that comes after the step was left", async () => {
  let answer!: (link: { url: string }) => void;
  flows.createInviteLink.mockReturnValue(new Promise(resolve => { answer = resolve; }));
  renderWithI18n(<Step items={[placement("c1", null), placement("c2", null)]} leads />);
  await chooseCreative("Best one");
  fireEvent.click(screen.getByRole("button", { name: "Where the ad leads" }));
  fireEvent.click(await screen.findByRole("option", { name: /Client channel/ }));
  await createLink();
  fireEvent.click(screen.getByRole("switch", { name: "Separate post for each placement" }));
  await act(async () => answer({ url: "https://t.me/+ours" }));
  expect(state()).toBe("individual,Join t.me/+old now,Join t.me/+old now");
});

it("does not go on while the link of a channel is being created, and never takes the previous one for it", async () => {
  let answer!: (link: { url: string }) => void, refuse!: (reason: Error) => void;
  flows.createInviteLink.mockImplementation(() => new Promise((resolve, reject) => { answer = resolve; refuse = reject; }));
  renderWithI18n(<Step items={[placement("c1", "Go https://t.me/+own")]} leads />);
  const lead = async () => { fireEvent.click(screen.getByRole("button", { name: "Where the ad leads" })); fireEvent.click(await screen.findByRole("option", { name: /Client channel/ })); };
  await lead();
  expect(screen.queryByText("Creating the link in Telegram…")).toBeNull();
  await createLink();
  expect(await screen.findByText("Creating the link in Telegram…")).toBeVisible();
  expect(problem()).toBe("newSale.problem.linkOpen");
  await act(async () => refuse(new Error("no")));
  expect(await screen.findByText(/Telegram could not create the invite link/)).toBeVisible();
  expect(problem()).toBe("newSale.problem.linkOpen");
  await createLink();
  expect(screen.queryByRole("alert")).toBeNull();
  // The post is edited meanwhile: the link comes into it as it is now.
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Text" }), { target: { value: "Come https://t.me/+own" } });
  expect(problem()).toBe("newSale.problem.linkOpen");
  await act(async () => answer({ url: "https://t.me/+ours" }));
  expect(state()).toBe("shared,Come https://t.me/+ours");
  expect(problem()).toBe("");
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
  // A tap elsewhere accepts the link, also where it leaves the cursor in the field.
  const link = screen.getByRole("textbox", { name: /Link in the post/ });
  act(() => link.focus());
  fireEvent.change(link, { target: { value: "t.me/+client" } });
  expect(problem()).toBe("newSale.problem.linkOpen");
  fireEvent.pointerDown(document.body);
  expect(problem()).toBe("");
  expect(state()).toBe("shared,Go https://t.me/+client,Go https://t.me/+client");
});

it("asks which link is the client's when the post has several", async () => {
  renderWithI18n(<Step items={[placement("c1", "Go https://t.me/client or https://t.me/partner")]} leads />);
  expect(screen.getByRole("textbox", { name: /Link in the post/ })).toHaveValue("");
  fireEvent.click(screen.getByRole("button", { name: "Which link leads to the client" }));
  fireEvent.click(await screen.findByRole("option", { name: "https://t.me/client" }));
  const link = screen.getByRole("textbox", { name: /Link in the post/ });
  fireEvent.change(link, { target: { value: "https://t.me/+new" } });
  fireEvent.blur(link);
  expect(state()).toBe("shared,Go https://t.me/+new or https://t.me/partner");
  expect(screen.getByRole("textbox", { name: /Link in the post/ })).toHaveValue("https://t.me/+new");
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

it("holds a creative that leads elsewhere than the link the deal is paid for", async () => {
  renderWithI18n(<Step items={[placement("c1", null)]} leads own={{}} />);
  await chooseCreative("Second one");
  const link = screen.getByRole("textbox", { name: /Link in the post/ });
  expect(link).toHaveValue("https://t.me/+paid");
  fireEvent.change(link, { target: { value: "t.me/+elsewhere" } });
  fireEvent.blur(link);
  expect(problem()).toBe("newSale.creativeLinkOpen");
  fireEvent.click(await screen.findByRole("button", { name: "https://t.me/+elsewhere" }));
  expect(problem()).toBe("");
  expect(state()).toBe("shared,Second https://t.me/+paid");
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
