import "@/components/ui/v2/dialog-test";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithI18n } from "@/test/render-with-i18n";
import type { SalePlacementDraft } from "../../ad-sale-types";
import type { PlacementManagedPostDraft } from "../../placement-post/placement-post-composer";
import { useAdSaleSharedPost } from "../../use-ad-sale-shared-post";
import { titledPost } from "./bot-post";
import { restorePosts } from "./kept-posts";
import { withPostLink } from "./post-link";
import { PostStep } from "./post-step";
import type { NewSale } from "./shared";

const flows = vi.hoisted(() => ({ imported: [] as ((draft: unknown) => void)[], start: vi.fn(), createInviteLink: vi.fn() }));
vi.mock("@/hooks/use-telegram-system-bot-post-flow", () => ({ useTelegramSystemBotPostFlow: ({ onImported }: { onImported: (draft: unknown) => void }) => {
  flows.imported.push(onImported);
  return { importStatus: "idle", sendStatus: "idle", error: "", startImport: flows.start, send: vi.fn() };
} }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/components/features/telegram/telegram/telegram-text-editor", () => ({ TelegramTextEditor: ({ value, onChange }: { value: string; onChange: (text: string) => void }) =>
  <textarea aria-label="Text" value={value} onChange={event => onChange(event.target.value)} /> }));
vi.mock("@/hooks/use-workspace-creative-options", () => ({ useWorkspaceCreativeOptions: (workspaceId?: string) => ({ loading: false, failed: false, items: workspaceId !== "workspace-1" ? [] : [
  { id: "cr1", title: "Best one", text: "", attachment: null, post: { text: "Join t.me/+old now", imageUrls: [], buttonRows: [[{ text: "Go", url: "https://t.me/+old" }]] } }] }) }));
vi.mock("@/lib/api", async original => ({ ...await original<typeof import("@/lib/api")>(), telegramChannelsApi: { createInviteLink: flows.createInviteLink } }));

const written = (text: string) => ({ title: text, text, imageUrls: [], buttonRows: [] }) as PlacementManagedPostDraft;
const placement = (channelId: string, post: string | null, more: Partial<SalePlacementDraft> = {}) => ({ key: channelId, channelId, date: "2099-06-15", time: "12:00", timezone: "UTC",
  managedPostDraft: post && written(post), ...more }) as SalePlacementDraft;
const channels = [{ id: "c1", title: "City" }, { id: "c2", title: "News" }, { id: "c3", title: "Client channel" }] as never;
const state = () => screen.getByTestId("state").textContent;

function Step({ items, mode = "shared", leads = false }: { items: SalePlacementDraft[]; mode?: NewSale["postMode"]; leads?: boolean }) {
  const [placements, setPlacements] = useState(items), [postMode, setPostMode] = useState(mode);
  const sale = { placements, setPlacements, postMode, setPostMode, leads, advertiserContact: "@client", effectiveChannelIds: items.map(item => item.channelId) } as unknown as NewSale;
  const post = useAdSaleSharedPost({ placements, setPlacements });
  return <>
    <output data-testid="state">{[postMode, ...placements.map(item => item.telegramPostId ?? item.managedPostDraft?.text ?? "none")].join()}</output>
    <output data-testid="buttons">{placements[0].managedPostDraft?.buttonRows.flat().map(item => item.url).join()}</output>
    <PostStep sale={sale} post={post} channels={channels} bot={{ connected: true, username: "bot", workspaceId: "bot-workspace" }} workspaceId="workspace-1" />
  </>;
}
const receive = (text: string) => { const last = flows.imported.at(-1)!; fireEvent.click(document.body); return waitFor(() => { last(written(text)); expect(state()).toContain(text); }); };
beforeEach(() => { flows.imported.length = 0; vi.clearAllMocks(); });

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
  fireEvent.click(screen.getByRole("radio", { name: /Saved creative/ }));
  fireEvent.click(screen.getByRole("button", { name: "Saved creative" }));
  fireEvent.click(await screen.findByRole("option", { name: "Best one" }));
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
  const post = { ...written("[Join](https://t.me/client) and https://t.me/client/5, https://t.me/other"), buttonRows: [[{ text: "Site", url: "https://example.com", style: "primary" as const }]] };
  expect(withPostLink(post, "https://t.me/+new")).toMatchObject({ text: "[Join](https://t.me/+new) and https://t.me/client/5, https://t.me/other", buttonRows: post.buttonRows });
  expect(titledPost(written("\n**Big sale**\nmore")).title).toBe("Big sale");
});

it("does not take a new post for a time that has passed, but keeps the one the sale has", () => {
  const { unmount } = renderWithI18n(<Step items={[placement("c1", null, { date: "2020-01-01" })]} />);
  expect(screen.getByText(/The time has passed/)).toBeVisible();
  expect(screen.queryByRole("button", { name: /bot/ })).toBeNull();
  unmount();
  renderWithI18n(<Step items={[placement("c1", "late", { date: "2020-01-01" })]} />);
  expect(screen.getByRole("button", { name: "Edit" })).toBeVisible();
});
