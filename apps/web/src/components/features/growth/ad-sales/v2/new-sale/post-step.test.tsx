import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { renderWithI18n } from "@/test/render-with-i18n";
import type { SalePlacementDraft } from "../../ad-sale-types";
import type { PlacementManagedPostDraft } from "../../placement-post/placement-post-composer";
import { useAdSaleSharedPost } from "../../use-ad-sale-shared-post";
import { bringPostsBack, putPostsAside } from "./kept-posts";
import { PostStep, postChoiceOf, type PostChoice } from "./post-step";
import type { NewSale } from "./shared";

vi.mock("@/hooks/use-telegram-system-bot-post-flow", () => ({ useTelegramSystemBotPostFlow: () => ({ importStatus: "idle", sendStatus: "idle", error: null, startImport: vi.fn(), send: vi.fn() }) }));
vi.mock("../../placement-post/placement-post-composer", () => ({ PlacementPostComposer: () => null }));

const written = (text: string) => ({ text, buttonRows: [], media: [] }) as unknown as PlacementManagedPostDraft;
const placement = (channelId: string, post: string | null) => ({ key: channelId, channelId, date: "2099-06-15", time: "12:00", timezone: "UTC",
  managedPostDraft: post && written(post) }) as SalePlacementDraft;
const channels = [{ id: "c1", title: "City" }, { id: "c2", title: "News" }] as never;
const state = () => screen.getByTestId("state").textContent;

function Steps({ posts, mode }: { posts: string[]; mode: NewSale["postMode"] }) {
  const [shown, setShown] = useState(true), [choice, setChoice] = useState<PostChoice | null>(null);
  const [placements, setPlacements] = useState(posts.map((post, index) => placement(`c${index + 1}`, post)));
  const [postMode, setPostMode] = useState(mode);
  const sale = { placements, setPlacements, postMode, setPostMode, publishedPostsByPlacement: {}, postsLoadingByPlacement: {}, loadPublishedPosts: vi.fn() } as unknown as NewSale;
  const post = useAdSaleSharedPost({ placements, setPlacements });
  return <>
    <output data-testid="state">{[postMode, ...placements.map(item => (item.managedPostDraft as { text?: string } | null)?.text ?? "none")].join()}</output>
    <button onClick={() => setShown(!shown)}>turn</button>
    <button onClick={() => { setChoice(null); setPlacements(JSON.parse(JSON.stringify(placements))); }}>reopen the draft</button>
    {shown && <PostStep sale={sale} post={post} channels={channels} bot={{}} choice={choice ?? postChoiceOf(sale)} onChoice={setChoice} />}
  </>;
}
const pick = (name: RegExp) => fireEvent.click(screen.getByRole("radio", { name }));
const leaveAndReturn = () => { for (let i = 0; i < 2; i++) fireEvent.click(screen.getByText("turn")); };

it("keeps every separate post while an existing one is chosen, also after another question", () => {
  renderWithI18n(<Steps posts={["first", "second"]} mode="individual" />);
  pick(/Choose a published|Pick|published/i);
  expect(state()).toBe("individual,none,none");
  leaveAndReturn();
  pick(/Paste a link/);
  pick(/later/i);
  leaveAndReturn();
  pick(/Write/);
  expect(state()).toBe("individual,first,second");
});

it.each([["an existing post", /Choose a published/], ["a link", /Paste a link/], ["later", /Add later/]])(
  "gives the written posts back after the draft was saved on %s and reopened", (_name, left) => {
    renderWithI18n(<Steps posts={["first", "second"]} mode="individual" />);
    pick(left);
    fireEvent.click(screen.getByText("reopen the draft"));
    expect(screen.getByRole("radio", { name: /From the bot/ })).not.toBeChecked();
    pick(/Write/);
    expect(state()).toBe("individual,first,second");
  });

it("returns one shared post to all placements", () => {
  renderWithI18n(<Steps posts={["same", "same"]} mode="shared" />);
  pick(/Paste a link/);
  expect(state()).toBe("individual,none,none");
  leaveAndReturn();
  pick(/Write/);
  expect(state()).toBe("shared,same,same");
});

it("keeps a separate post of one placement apart when the other has none", () => {
  const aside = putPostsAside([placement("c1", "first"), placement("c2", null)], true, true);
  expect(aside.map(item => item.managedPostDraft)).toEqual([null, null]);
  const back = bringPostsBack(JSON.parse(JSON.stringify(aside)));
  expect(back.separate).toBe(true);
  expect(back.placements.map(item => [item.managedPostDraft, item.writtenPost])).toEqual([[written("first"), undefined], [null, undefined]]);
});

it("still offers the written post when its time has already passed", () => {
  vi.useFakeTimers({ now: new Date("2100-01-01T00:00:00Z") });
  renderWithI18n(<Steps posts={["late"]} mode="shared" />);
  pick(/Paste a link/);
  pick(/Write/);
  vi.useRealTimers();
  expect(state()).toBe("shared,late");
});
