import { expect, it } from "vitest";
import { withSource } from "@/components/features/telegram/post-choice/post-value";
import { emptyCrossPromotionPost, type CrossPromotionModalDraft } from "../../cross-promotion-plan-draft";
import { dayHoldsWork, removePublication, type Exits } from "./exits";
import { changePost, draftToSave, postValue, withSavedAnswers } from "./post-answer";

const text = (value: string) => ({ ...emptyCrossPromotionPost(), text: value });
const settings = (date: string) => ({ formatIds: {}, times: { a: "10:00" }, dates: { a: date } });
const exits: Exits = { publisherIds: ["a"], date: "2030-01-11", time: "10:00", post: text("First"), publisherSettings: settings("2030-01-11"),
  additionalPublisherPosts: [{ id: "second", post: text("Second"), settings: settings("2030-01-13") }] };

it("keeps the written post while it is left for later, and gives it back", () => {
  const later = changePost(exits, "second", (value) => withSource(value, "later")), [second] = later.additionalPublisherPosts;
  expect(second).toMatchObject({ post: { text: "" }, answer: { source: "later" } });
  expect(changePost(later, "second", (value) => withSource(value, "write")).additionalPublisherPosts[0].post.text).toBe("Second");
  // Its day is not taken off with the text.
  expect(dayHoldsWork(later, "2030-01-13")).toBe(true);
});

it("keeps the answer with its publication when that one becomes the first, and brings no removed one back", () => {
  const moved = removePublication(changePost(exits, "second", (value) => withSource(value, "later")), "main");
  expect(moved).toMatchObject({ main: { id: "second", answer: { source: "later" } }, post: { text: "" }, additionalPublisherPosts: [] });
  expect(changePost(moved, "main", (value) => withSource(value, "write"))).toBe(moved);
});

it("saves the answers without the posts of the other sources", () => {
  const later = changePost(changePost(exits, "second", (value) => withSource(value, "later")), "main", (value) => withSource(value, "later"));
  const draft = { ...later, mainPublication: later.main, ownPostAnswer: { source: "write", kept: { bot: { draft: text("Own") } } } } as unknown as CrossPromotionModalDraft;
  const saved = draftToSave(draft);
  expect(saved.mainPublication?.answer).toEqual({ source: "later" });
  expect(saved.additionalPublisherPosts?.[0].answer).toEqual({ source: "later" });
  expect(saved.ownPostAnswer).toEqual({ source: "write" });
});

it("starts with the bot, and reads an older saved draft without a post as one left for later", () => {
  const empty = emptyCrossPromotionPost();
  expect(postValue({ post: empty }).source).toBe("bot");
  expect(postValue({ post: text("Old") }).source).toBe("write");
  // Written in the classic window after it was left for later.
  expect(postValue({ post: text("Old"), answer: { source: "later" } })).toMatchObject({ source: "write", draft: { text: "Old" } });
  const old = withSavedAnswers({ post: empty, additionalPublisherPosts: [{ id: "second", post: text("Old"), settings: settings("") }] } as unknown as CrossPromotionModalDraft);
  expect(old.mainPublication).toEqual({ id: "main", answer: { source: "later" } });
  expect(old.additionalPublisherPosts?.[0].answer).toBeUndefined();
});
