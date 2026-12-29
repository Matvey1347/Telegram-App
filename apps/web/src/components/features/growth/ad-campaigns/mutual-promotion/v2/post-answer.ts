import type { TelegramSystemBotPostDraft } from "@telegram-system/shared";
import { hasPost, type PostValue } from "@/components/features/telegram/post-choice/post-value";
import { emptyCrossPromotionPost, type CrossPromotionModalDraft, type PostAnswer } from "../../cross-promotion-plan-draft";
import { changePublication, publications, type Exits } from "./exits";

type Answered = { post: TelegramSystemBotPostDraft; answer?: PostAnswer };
/** The own post waits for the bot under this name, a publication under its id. */
export const OWN_POST = "own";
/** Whose wait for the bot it is: a draft in this browser or a saved plan. */
export const promotionImportOwner = (id: string) => `promotion:${id}`;

/**
 * The post and where it comes from, as the shared choice reads them. Nothing answered yet: the usual way is the bot.
 * The classic window writes a post without touching the answer, so a post that is there is never "later".
 */
export const postValue = ({ post, answer }: Answered): PostValue => {
  const given = hasPost(post), source = answer && !(answer.source === "later" && (given || !answer.laterChosen)) ? answer.source : given ? "write" : "bot";
  return { source, draft: source === "later" ? null : post, kept: answer?.kept };
};
export const answeredPost = ({ source, draft, kept }: PostValue): Required<Answered> =>
  ({ post: draft ?? emptyCrossPromotionPost(), answer: { source, kept, ...(source === "later" ? { laterChosen: true } : {}) } });

/** Changes the post of one publication. A removed one, such as an upload was made for, stays removed. */
export function changePost(exits: Exits, id: string, update: (current: PostValue) => PostValue): Exits {
  const item = publications(exits).find((publication) => publication.id === id);
  return item ? changePublication(exits, id, answeredPost(update(postValue(item)))) : exits;
}

const withoutKept = <T extends { answer?: PostAnswer }>(item: T): T => item.answer ? { ...item, answer: { source: item.answer.source, ...(item.answer.laterChosen && { laterChosen: true }) } } : item;
/** The posts of the answers not chosen stay in this browser. */
export const draftToSave = (draft: CrossPromotionModalDraft): CrossPromotionModalDraft => ({
  ...draft,
  mainPublication: draft.mainPublication && withoutKept(draft.mainPublication),
  additionalPublisherPosts: draft.additionalPublisherPosts?.map(withoutKept),
  ownPostAnswer: draft.ownPostAnswer && { source: draft.ownPostAnswer.source, ...(draft.ownPostAnswer.laterChosen && { laterChosen: true }) },
});
/** Old empty drafts carry no proof that the person chose to add a post later. */
export const withSavedAnswers = (draft: CrossPromotionModalDraft): CrossPromotionModalDraft => draft;
