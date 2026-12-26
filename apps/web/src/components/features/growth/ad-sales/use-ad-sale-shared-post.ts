import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { useTelegramSystemBotPostFlow } from "@/hooks/use-telegram-system-bot-post-flow";
import { renderAdSaleBotPreview } from "./ad-sale-invite-template";
import type { SalePlacementDraft } from "./ad-sale-types";
import type { PlacementManagedPostDraft } from "./placement-post/placement-post-composer";
import { hasPlacementPostContent } from "./placement-post/placement-post-content";

/** The owner of the imports a sale draft waits for; a separate post adds its placement: "ad-sale:<draft>:<placement>". */
export const saleImportOwner = (draftId: string) => `ad-sale:${draftId}`;

/** The one post of the whole sale and its exchange with the system bot; both designs draw it. */
export function useAdSaleSharedPost({ placements, setPlacements, workspaceId, systemBotUsername, onImported, enabled, draftId }: {
  placements: SalePlacementDraft[];
  setPlacements: Dispatch<SetStateAction<SalePlacementDraft[]>>;
  workspaceId?: string | null;
  systemBotUsername?: string | null;
  onImported?: () => void;
  enabled?: boolean;
  /** The draft on the screen: only the one that asked for a post gets it. The classic window does not say. */
  draftId?: string | null;
}) {
  const [pendingSharedDraft, setPendingSharedDraft] =
    useState<PlacementManagedPostDraft | null>(null);
  const placementDraft = placements.find(
    (item) => item.managedPostDraft,
  )?.managedPostDraft;
  const draft = placementDraft ?? pendingSharedDraft;
  const draftHasContent = placements.length
    ? placements.every((placement) => hasPlacementPostContent(placement.managedPostDraft))
    : hasPlacementPostContent(pendingSharedDraft);
  const updateSharedDraft = (
    nextDraft: PlacementManagedPostDraft | null,
    clearInviteLinks = false,
  ) => {
    if (!placements.length) {
      setPendingSharedDraft(nextDraft);
      return;
    }
    setPlacements((current) => current.map((placement) => ({
      ...placement,
      managedPostDraft: nextDraft,
      ...(clearInviteLinks ? { inviteLinkUrl: "" } : {}),
      telegramPostId: null,
    })));
  };
  useEffect(() => {
    if (!pendingSharedDraft || !placements.length) return;
    setPlacements((current) => current.map((placement) => ({
      ...placement,
      managedPostDraft: pendingSharedDraft,
      telegramPostId: null,
    })));
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPendingSharedDraft(null);
  }, [pendingSharedDraft, placements.length, setPlacements]);
  const previewInviteLink = placements.find((placement) =>
    placement.inviteLinkUrl?.trim(),
  )?.inviteLinkUrl;
  const botFlow = useTelegramSystemBotPostFlow({
    mode: "single",
    recoveryKey: draftId === undefined ? "ad-sale" : draftId ? saleImportOwner(draftId) : undefined,
    ownImport: draftId !== undefined,
    importContext: "Ad sale",
    workspaceId,
    botUsername: systemBotUsername,
    enabled,
    onImported: (importedDraft) => {
      onImported?.();
      updateSharedDraft(importedDraft);
    },
    previewDraft: draft
      ? renderAdSaleBotPreview(draft, previewInviteLink)
      : null,
    errorCopy: {
      read: "Could not load the post from Telegram. Try again.",
      start: "Could not prepare the bot workspace. Try again.",
      preview: "Could not send the post to the bot. Try again.",
    },
  });
  return { draft, draftHasContent, updateSharedDraft, botFlow };
}

export function systemBotConnectUrl(username?: string | null) {
  const normalized = username?.trim().replace(/^@+/, "");
  return normalized ? `https://t.me/${encodeURIComponent(normalized)}?start=connect` : null;
}
