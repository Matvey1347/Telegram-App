import "@/components/ui/v2/dialog-test";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithI18n } from "@/test/render-with-i18n";
import type { SalePlacementDraft } from "../../ad-sale-types";
import type { PlacementManagedPostDraft } from "../../placement-post/placement-post-composer";
import { useAdSaleSharedPost } from "../../use-ad-sale-shared-post";
import { titledPost } from "./bot-post";
import { restorePosts } from "./kept-posts";
import { isPostLink, postLinks, withPostLink } from "./post-link";
import { PostStep } from "./post-step";
import { saleProblem } from "./sale-problems";
import type { NewSale } from "./shared";

const flows = vi.hoisted(() => ({ imported: [] as ((draft: unknown) => void)[], start: vi.fn(), drop: vi.fn(), createInviteLink: vi.fn() }));
vi.mock("@/hooks/use-telegram-system-bot-post-flow", () => ({ useTelegramSystemBotPostFlow: ({ onImported }: { onImported: (draft: unknown) => void }) => {
  flows.imported.push(onImported);
  return { importStatus: "idle", sendStatus: "idle", error: "", startImport: flows.start, dropImport: flows.drop, send: vi.fn() };
} }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/components/features/telegram/telegram/telegram-text-editor", () => ({ TelegramTextEditor: ({ value, onChange }: { value: string; onChange: (text: string) => void }) =>
  <textarea aria-label="Text" value={value} onChange={event => onChange(event.target.value)} /> }));
vi.mock("@/hooks/use-workspace-creative-options", () => ({ useWorkspaceCreativeOptions: (workspaceId?: string) => ({ loading: false, failed: false, items: workspaceId !== "workspace-1" ? [] : [
  { id: "cr1", title: "Best one", text: "", attachment: null, post: { text: "Join t.me/+old now", imageUrls: [], buttonRows: [[{ text: "Go", url: "https://t.me/+old" }]] } },
  { id: "cr2", title: "Second one", text: "", attachment: null, post: { text: "Second https://t.me/+second", imageUrls: [], buttonRows: [] } },
  { id: "cr3", title: "Open place", text: "", attachment: null, post: { text: "Go {{invite_link}}", imageUrls: [], buttonRows: [] } }] }) }));
vi.mock("@/lib/api", async original => ({ ...await original<typeof import("@/lib/api")>(), telegramChannelsApi: { createInviteLink: flows.createInviteLink } }));

const written = (text: string) => ({ title: text, text, imageUrls: [], buttonRows: [] }) as PlacementManagedPostDraft;
const placement = (channelId: string, post: string | null, more: Partial<SalePlacementDraft> = {}) => ({ key: channelId, channelId, date: "2099-06-15", time: "12:00", timezone: "UTC",
  managedPostDraft: post && written(post), ...more }) as SalePlacementDraft;
const channels = [{ id: "c1", title: "City" }, { id: "c2", title: "News" }, { id: "c3", title: "Client channel" }] as never;
const problem = () => screen.getByTestId("problem").textContent;
const state = () => screen.getByTestId("state").textContent;

function Step({ items, mode = "shared", leads = false }: { items: SalePlacementDraft[]; mode?: NewSale["postMode"]; leads?: boolean }) {
  const [placements, setPlacements] = useState(items), [postMode, setPostMode] = useState(mode);
  const sale = { draftId: "draft-a", placements, setPlacements, postMode, setPostMode, leads, advertiserContact: "@client", effectiveChannelIds: items.map(item => item.channelId) } as unknown as NewSale;
  const post = useAdSaleSharedPost({ placements, setPlacements });
  return <>
    <output data-testid="problem">{saleProblem(sale, "post")}</output>
    <output data-testid="state">{[postMode, ...placements.map(item => item.telegramPostId ?? item.managedPostDraft?.text ?? "none")].join()}</output>
    <output data-testid="buttons">{placements[0].managedPostDraft?.buttonRows.flat().map(item => item.url).join()}</output>
    <PostStep sale={sale} post={post} channels={channels} bot={{ connected: true, username: "bot", workspaceId: "bot-workspace" }} workspaceId="workspace-1" onCreative={() => undefined} />
  </>;
}
const chooseCreative = async (name: string) => {
  fireEvent.click(screen.getByRole("radio", { name: /Saved creative/ }));
  fireEvent.click(screen.getByRole("button", { name: "Saved creative" }));
  fireEvent.click(await screen.findByRole("option", { name }));
};
const receive = (text: string) => { const last = flows.imported.at(-1)!; fireEvent.click(document.body); return waitFor(() => { last(written(text)); expect(state()).toContain(text); }); };
beforeEach(() => { flows.imported.length = 0; vi.clearAllMocks(); localStorage.clear(); });

it("offers an ordinary sale only the bot, and shows the received post with nothing but Edit", async () => {
  renderWithI18n(<Step items={[placement("c1", null)]} />);
  expect(screen.queryAllByRole("radio")).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "Get the post from the bot" }));
  expect(flows.start).toHaveBeenCalledOnce();
  await receive("New course");
  expect(screen.getAllByRole("button").map(item => item.textContent)).toEqual(["Edit"]);
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  expect(screen.getByRole("button", { name: "Done" })).toBeVisible();
  expect(screen.queryByText("Post title")).toBeNull();
  expect(screen.queryByText(/Replace/i)).toBeNull();
  const settings = screen.getByRole("textbox", { name: "Text" });
  expect(screen.getAllByText("New course")[0].compareDocumentPosition(settings) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // The settings stay open while the text is retyped from nothing.
  fireEvent.change(settings, { target: { value: "" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Text" }), { target: { value: "Another" } });
  expect(state()).toBe("shared,Another");
});

it("hides everything for a sale without a post and gives every separate post back", () => {
  renderWithI18n(<Step items={[placement("c1", "first"), placement("c2", "second")]} mode="individual" />);
  const none = screen.getAllByRole("switch")[0];
  expect(none).toHaveAccessibleName("No post");
  fireEvent.click(none);
  expect(state()).toBe("none,first,second");
  expect(screen.queryAllByRole("button")).toEqual([]);
  fireEvent.click(none);
  expect(state()).toBe("individual,first,second");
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
  const none = screen.getByRole("switch", { name: "No post" });
  fireEvent.click(none); fireEvent.click(none);
  expect(state()).toBe("individual,post-1");
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  expect(state()).toBe("individual,mine");
});

it("puts the link into a saved creative of a leads deal, created by itself for a channel we manage", async () => {
  flows.createInviteLink.mockResolvedValue({ url: "https://t.me/+ours" });
  renderWithI18n(<Step items={[placement("c1", null)]} leads />);
  expect(screen.getAllByRole("radio").map(item => item.textContent)).toEqual([expect.stringContaining("From the bot"), expect.stringContaining("Saved creative")]);
  await chooseCreative("Best one");
  const link = screen.getByRole("textbox", { name: /Link in the post/ });
  expect(link).toHaveValue("https://t.me/+old");
  fireEvent.change(link, { target: { value: "t.me/+client" } });
  fireEvent.blur(link);
  expect(state()).toBe("shared,Join https://t.me/+client now");
  fireEvent.click(screen.getByRole("button", { name: "Where the ad leads" }));
  expect(screen.queryByRole("option", { name: /City/ })).toBeNull();
  fireEvent.click(await screen.findByRole("option", { name: /Client channel/ }));
  await waitFor(() => expect(state()).toBe("shared,Join https://t.me/+ours now"));
  expect(screen.getByTestId("buttons")).toHaveTextContent("https://t.me/+ours");
  expect(flows.createInviteLink).toHaveBeenCalledExactlyOnceWith("c3", { title: "@client 2099-06-15", requestNeeded: true });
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

it("gives up the post still on its way from the bot when another choice is made", async () => {
  renderWithI18n(<Step items={[placement("c1", null), placement("c2", null)]} leads />);
  await chooseCreative("Best one");
  expect(flows.drop).toHaveBeenCalledOnce();
  const stored = "telegram-system-bot-post-import:bot-workspace:single:ad-sale:";
  localStorage.setItem(`${stored}draft-a:c2`, "w1");
  localStorage.setItem(`${stored}draft-b:c2`, "w2");
  fireEvent.click(screen.getByRole("switch", { name: "Separate post for each placement" }));
  expect(flows.drop).toHaveBeenCalledTimes(2);
  expect(localStorage.getItem(`${stored}draft-a:c2`)).toBeNull();
  expect(localStorage.getItem(`${stored}draft-b:c2`)).toBe("w2");
  fireEvent.click(screen.getByRole("switch", { name: "No post" }));
  expect(flows.drop).toHaveBeenCalledTimes(3);
});

it("never puts a late link into another post, and uses it when it is asked for again", async () => {
  let answer!: (link: { url: string }) => void;
  flows.createInviteLink.mockReturnValue(new Promise(resolve => { answer = resolve; }));
  renderWithI18n(<Step items={[placement("c1", null)]} leads />);
  await chooseCreative("Best one");
  const lead = async () => { fireEvent.click(screen.getByRole("button", { name: "Where the ad leads" })); fireEvent.click(await screen.findByRole("option", { name: /Client channel/ })); };
  await lead();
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
  expect(flows.drop).toHaveBeenCalledOnce();
  // Asked for after the link, so it is the last choice and the link must not end the wait.
  fireEvent.click(screen.getByRole("button", { name: "Get another post" }));
  await act(async () => answer({ url: "https://t.me/+ours" }));
  expect(state()).toBe("shared,Go https://t.me/+ours");
  expect(flows.drop).toHaveBeenCalledOnce();
});

it("forgets a link that comes after the step was left", async () => {
  let answer!: (link: { url: string }) => void;
  flows.createInviteLink.mockReturnValue(new Promise(resolve => { answer = resolve; }));
  renderWithI18n(<Step items={[placement("c1", null), placement("c2", null)]} leads />);
  await chooseCreative("Best one");
  fireEvent.click(screen.getByRole("button", { name: "Where the ad leads" }));
  fireEvent.click(await screen.findByRole("option", { name: /Client channel/ }));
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
  expect(problem()).toBe("newSale.problem.linkOpen");
  await act(async () => refuse(new Error("no")));
  expect(screen.getByRole("alert")).toHaveTextContent(/did not create the link/);
  expect(problem()).toBe("newSale.problem.linkOpen");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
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
  fireEvent.click(screen.getByRole("switch", { name: "No post" }));
  expect(problem()).toBe("");
  fireEvent.click(screen.getByRole("switch", { name: "No post" }));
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
  expect(screen.queryByRole("textbox", { name: /Link in the post/ })).toBeNull();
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
