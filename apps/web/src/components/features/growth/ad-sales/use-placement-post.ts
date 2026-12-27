import { useState } from "react";
import type { TelegramAdSale } from "@telegram-system/shared";
import { buildTelegramPostsUrl } from "@/lib/features/telegram/telegram-posts-url";
import { useDealText } from "../use-deal-text";
import type { PlacementDraft, PlacementPostOption } from "./ad-sales-sale-detail-editors";
import type { PlacementManagedPostDraft } from "./placement-post/placement-post-composer";

/** The post of one placement: written here, received from the bot, picked or linked. Shared by both designs. */
export function usePlacementPost(props: {
  placement: TelegramAdSale["placements"][number];
  draft: PlacementDraft;
  onLoadPosts: () => Promise<PlacementPostOption[]>;
  onSave: (
    draft?: PlacementManagedPostDraft,
    attachment?: { telegramPostUrl?: string; telegramPostId?: string },
  ) => Promise<boolean | void>;
}) {
  const { t } = useDealText();
  const [postEditorOpen, setPostEditorOpen] = useState(() => false);
  const [postUrl, setPostUrl] = useState("");
  const [postSaving, setPostSaving] = useState(false);
  const [postError, setPostError] = useState("");
  const [postOptions, setPostOptions] = useState<PlacementPostOption[]>([]);
  const [postOptionsLoading, setPostOptionsLoading] = useState(false);
  const [selectedPostId, setSelectedPostId] = useState("");
  const [postInputMode, setPostInputMode] = useState<"select" | "link">(
    "select",
  );
  const [managedPostDraft, setManagedPostDraft] =
    useState<PlacementManagedPostDraft | null>(() =>
      props.placement.managedPost
        ? {
            title: props.placement.managedPost.title,
            text: props.placement.managedPost.text ?? "",
            imageUrls: props.placement.managedPost.imageUrls ?? [],
            mediaItems: props.placement.managedPost.mediaItems,
            buttonRows: props.placement.managedPost.buttonRows ?? [],
          }
        : null,
    );
  const [creatingPost, setCreatingPost] = useState(Boolean(managedPostDraft));
  const [postEdited, setPostEdited] = useState(false);
  const hasLinkedPost = Boolean(
    props.placement.managedPostId || props.draft.telegramPostId,
  );
  const systemPostUrl = props.placement.managedPostId
    ? buildTelegramPostsUrl({
        channelId: props.placement.telegramChannelId,
        postId: props.placement.managedPostId,
        postView: "editor",
      })
    : null;
  const telegramPostUrl =
    props.placement.telegramPostUrl ??
    props.placement.managedPost?.telegramMessageUrls[0] ??
    null;

  const openPostEditor = async (mode: "select" | "link") => {
    setCreatingPost(false);
    setPostEditorOpen(true);
    setPostInputMode(mode);
    setPostError("");
    if (mode !== "select" || postOptions.length || postOptionsLoading) return;
    setPostOptionsLoading(true);
    setPostError("");
    try {
      setPostOptions(await props.onLoadPosts());
    } catch (cause) {
      setPostError(
        cause instanceof Error ? cause.message : t("dealCard.post.loadError"),
      );
    } finally {
      setPostOptionsLoading(false);
    }
  };

  const saveChanges = async () => {
    if (creatingPost) {
      if (!managedPostDraft) {
        setPostError(t("dealCard.post.needDraft"));
        return;
      }
      await props.onSave(
        !props.placement.managedPostId || postEdited
          ? managedPostDraft
          : undefined,
      );
      return;
    }
    if (!postEditorOpen) {
      await props.onSave();
      return;
    }
    const payload =
      postInputMode === "link"
        ? postUrl.trim()
          ? { telegramPostUrl: postUrl.trim() }
          : null
        : selectedPostId
          ? { telegramPostId: selectedPostId }
          : null;
    if (!payload) {
      if (!postUrl.trim() && !selectedPostId) {
        await props.onSave();
        return;
      }
      setPostError(t("dealCard.post.needChoice"));
      return;
    }
    setPostSaving(true);
    setPostError("");
    try {
      // A refused save keeps the chosen post, so that the next try sends it again.
      if (await props.onSave(undefined, payload) === false) return;
      setPostUrl("");
      setSelectedPostId("");
      setPostEditorOpen(false);
    } catch (cause) {
      setPostError(
        cause instanceof Error ? cause.message : t("dealCard.post.saveError"),
      );
    } finally {
      setPostSaving(false);
    }
  };

  /** A changed text of the post being written. */
  const changeDraft = (next: PlacementManagedPostDraft) => {
    setManagedPostDraft(next);
    setPostEdited(true);
    setCreatingPost(true);
  };
  const importDraft = (next: PlacementManagedPostDraft) => {
    changeDraft(next);
    setPostEditorOpen(false);
    setPostError("");
  };
  const startCreating = () => {
    setCreatingPost(true);
    setPostEditorOpen(false);
    setPostError("");
  };
  /** Nothing to save until the post arrives, unless one is already written. */
  const waitForBot = () => {
    setCreatingPost(Boolean(managedPostDraft));
    setPostEditorOpen(false);
    setPostError("");
  };

  return {
    /** Holds a written, received, picked or linked post that is not saved yet. */
    pending: postEdited || Boolean(postUrl.trim() || selectedPostId),
    waitForBot, creatingPost, postEditorOpen, postInputMode, postUrl, setPostUrl, selectedPostId, setSelectedPostId,
    postOptions, postOptionsLoading, postSaving, postError, setPostError, managedPostDraft, setManagedPostDraft,
    hasLinkedPost, systemPostUrl, telegramPostUrl, openPostEditor, startCreating, changeDraft, importDraft, saveChanges,
  };
}
