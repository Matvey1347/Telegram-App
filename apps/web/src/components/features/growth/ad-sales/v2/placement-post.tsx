"use client";

import { ExternalLink } from "lucide-react";
import { useState } from "react";
import { PostChoice } from "@/components/features/telegram/post-choice/post-choice";
import { SendPostButton } from "@/components/features/telegram/post-choice/send-post-button";
import { titledPost, type PostSource } from "@/components/features/telegram/post-choice/post-value";
import { StepFold, StepGroup } from "@/components/ui/v2/step-parts";
import { buildTelegramPostsUrl } from "@/lib/features/telegram/telegram-posts-url";
import { useDealText } from "../../use-deal-text";
import { renderAdSaleBotPreview } from "../ad-sale-invite-template";
import { PostMetrics } from "../ad-sale-post-metrics";
import type { PlacementEditorProps } from "../ad-sales-sale-detail-editors";
import { PublishedPostField, type PublishedPost } from "./published-post-field";
import { planToShow, storedPost, useDealPost } from "./use-deal-post";
import { usePending } from "./use-pending";
import { ViewFooter } from "./view-footer";

const SOURCES: readonly PostSource[] = ["bot", "write", "published", "later", "none"];
/** A linked post can only be changed for another one. */
const LINKED_SOURCES: readonly PostSource[] = ["bot", "write", "published"];

/** «Где пост?» of one placement of a recorded deal. */
export function PlacementPost({ adding, onPending, ...props }: PlacementEditorProps & { adding?: boolean; onPending?: (pending: boolean) => void }) {
  const { t } = useDealText();
  const { placement, draft, channelName } = props, { managedPost } = placement;
  const connected = props.systemBotConnected === true;
  const post = useDealPost({ owner: placement.id, context: `Ad sale · ${channelName}`, bot: { workspaceId: props.workspaceId, username: props.systemBotUsername, connected },
    stored: () => storedPost(managedPost ? { title: managedPost.title, text: managedPost.text ?? "", imageUrls: managedPost.imageUrls ?? [],
      mediaItems: managedPost.mediaItems, buttonRows: managedPost.buttonRows ?? [] } : null, planToShow(placement.postPlan, adding)) });
  const [published, setPublished] = useState<PublishedPost>({});
  const [error, setError] = useState("");
  // A name given to the post by hand does not follow its text.
  const ownTitle = managedPost && titledPost({ title: "", text: managedPost.text ?? "", imageUrls: [], buttonRows: [] }).title !== managedPost.title ? managedPost.title : undefined;
  const linked = Boolean(placement.managedPostId || draft.telegramPostId);
  const chosen = published.telegramPostId || published.telegramPostUrl?.trim();
  usePending(post.touched || Boolean(chosen), onPending);

  const save = async () => {
    setError("");
    const { source } = post.value, answer = post.answer();
    if (source === "published" && !chosen) return setError(t("dealCard.post.needChoice"));
    if (source !== "published" && (answer.empty || linked && answer.plan)) return setError(t("dealCard.post.empty"));
    const done = source === "published"
      ? await props.onSave(undefined, published.telegramPostId ? { telegramPostId: published.telegramPostId } : { telegramPostUrl: published.telegramPostUrl!.trim() })
      : await (answer.plan ? props.onSave(undefined, undefined, answer.plan) : answer.draft ? props.onSave(ownTitle ? { ...answer.draft, title: ownTitle } : answer.draft) : props.onSave());
    // A refused save keeps the answer, so that the next try sends it again.
    if (done === false) return;
    post.saved();
    setPublished({});
  };

  const { value } = post;
  const choice = <PostChoice owner={post.owner} bot={post.bot} sources={linked ? LINKED_SOURCES : SOURCES} value={value} workspaceId={props.workspaceId}
    channel={{ title: channelName, photoUrl: props.channelPhotoUrl }} onChange={update => { setError(""); post.change(update); }}
    published={<PublishedPostField value={published} onLoad={props.onLoadPosts} onChange={next => { setError(""); setPublished(next); }} />}
    underPreview={value.draft && <SendPostButton connected={connected} draft={renderAdSaleBotPreview(value.draft)} />} />;
  const link = "inline-flex min-h-11 items-center gap-1.5 text-[15px] font-medium text-blue-300";
  const telegramUrl = placement.telegramPostUrl ?? managedPost?.telegramMessageUrls[0];
  return <>
    <StepGroup>
      {linked ? <>
        <div className="rounded-2xl border border-neutral-800 px-4 py-2.5">
          <p className="text-[15px] font-[600] wrap-anywhere">{managedPost?.title || t(draft.telegramPostId ? "dealCard.post.published" : "dealCard.post.managed")}</p>
          {placement.telegramPost && <PostMetrics className="mt-1" views={placement.telegramPost.viewsCount} reactions={placement.telegramPost.reactionsCount}
            comments={placement.telegramPost.commentsCount} forwards={placement.telegramPost.forwardsCount} />}
          <div className="flex flex-wrap gap-x-5">
            {placement.managedPostId && <a href={buildTelegramPostsUrl({ channelId: placement.telegramChannelId, postId: placement.managedPostId, postView: "editor" })} className={link}>
              {t("dealCard.post.openSystem")}<ExternalLink size={14} aria-hidden /></a>}
            {!placement.deletedAt && telegramUrl && <a href={telegramUrl} target="_blank" rel="noreferrer" className={link}>
              {t("dealCard.post.openTelegram")}<ExternalLink size={14} aria-hidden /></a>}
          </div>
        </div>
        <StepFold title={t(managedPost ? "dealCard.post.openEdit" : "dealCard.post.change")}>{choice}</StepFold>
      </> : choice}
      {error && <p role="alert" className="mt-2 text-sm text-rose-300">{error}</p>}
    </StepGroup>
    <ViewFooter error={props.error} loading={props.saving} onClick={() => void save()}>{t("dealCard.save")}</ViewFooter>
  </>;
}
