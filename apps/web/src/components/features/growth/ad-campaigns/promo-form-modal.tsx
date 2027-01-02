"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  normalizeTelegramPostMediaItems,
  telegramPostPhotoUrls,
  type ResolvedEmoji,
} from "@telegram-system/shared";
import {
  iconsApi,
  telegramSystemBotApi,
  type Icon,
  type Promo,
  type TelegramChannel,
} from "@/lib/api";
import { emojiIcons } from "@/lib/emoji-icons";
import { iconToResolvedEmoji } from "@/lib/resolved-emoji";
import {
  extractAutoPrefilledPostTitle,
  extractFirstEmoji,
} from "@/lib/features/telegram/telegram-post-title";
import { useTelegramSystemBotPostFlow } from "@/hooks/use-telegram-system-bot-post-flow";
import {
  useWorkspaceModalDrafts,
  type WorkspaceFormDraft,
} from "@/hooks/use-workspace-modal-drafts";
import { selectedWorkspaceDraftScope } from "@/lib/workspace-modal-drafts";
import {
  renderPromoInviteLink,
  type ReusablePromoPost,
} from "./promo-invite-template";
import { PromoFormView } from "./promo-form-view";
import { PromoLinkReplace } from "./promo-link-replace";
import { hasPost } from "@/components/features/telegram/post-choice/post-value";
import { PromoPostChoice } from "./promo-post-choice";
import { hasWaitingPromoBatch, usePromoBatch } from "./use-promo-batch";

import { useOptionalI18n } from "@/providers/i18n-provider";
import { useAppearance } from "@/providers/appearance-provider";
import {
  emptyPromoPost as emptyPost,
  emptyPromoModalDraft,
  hasPromoPostContent,
  isMeaningfulPromoModalDraft,
  normalizePromoModalDraft,
  fromPromoPostValue,
  postFromPromo,
  promoPostAnswer,
  promoPostPlan,
  promoPostValue,
  promoPayloadOwner,
  type PromoClient,
  type PromoFormPayload,
  type PromoModalDraft,
} from "./promo-form-model";

export type { PromoFormPayload } from "./promo-form-model";

export function PromoFormModal({
  open,
  onClose,
  onSubmit,
  title,
  initial,
  channels,
  botAdsScope,
  saving,
  defaultIsClient = false,
  defaultIsLeads = false,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (payload: PromoFormPayload) => void | Promise<void>;
  title: string;
  initial?: Promo;
  channels: TelegramChannel[];
  botAdsScope?: string;
  saving?: boolean;
  defaultIsClient?: boolean;
  defaultIsLeads?: boolean;
}) {
  const v2 = useAppearance().appearance.design === "v2";
  const i18n = useOptionalI18n();
  const t = i18n?.hasNamespaces?.(["ad-sales/common"]) === false ? undefined : i18n?.t;
  const ensureNamespaces = i18n?.ensureNamespaces;
  useEffect(() => {
    if (open) void ensureNamespaces?.(["ad-sales/common"]);
  }, [open, ensureNamespaces]);
  const [iconId, setIconId] = useState<string | null>(null);
  const [assignedMemberId, setAssignedMemberId] = useState<string | null>(null);
  const [channelId, setChannelId] = useState("");
  const [client, setClient] = useState<PromoClient | null>(null);
  const [isClient, setIsClient] = useState(defaultIsClient);
  const [isLeads, setIsLeads] = useState(defaultIsLeads);
  const [leadTypes, setLeadTypes] = useState<string[]>([]);
  // Picking a client belongs to the new design; the classic window stays as it was.
  const [titleValue, setTitleValue] = useState("");
  const [{ post, answer }, setPostAnswer] = useState(() => ({
    post: emptyPost(),
    answer: promoPostAnswer(),
  }));
  const setPost = useCallback(
    (
      next:
        | ReusablePromoPost
        | ((current: ReusablePromoPost) => ReusablePromoPost),
    ) =>
      setPostAnswer((current) => ({
        ...current,
        post: typeof next === "function" ? next(current.post) : next,
      })),
    [],
  );
  const [error, setError] = useState("");
  const [postEditorExpanded, setPostEditorExpanded] = useState(false);
  const [autoIcon, setAutoIcon] = useState<Icon | null>(null);
  const [draftIconPresentation, setDraftIconPresentation] =
    useState<ResolvedEmoji | null>(null);
  const manualIconRef = useRef(false);
  const requestedEmojiRef = useRef("");

  useEffect(() => {
    if (!open) return;
    // A controlled modal is reset only when a new open/edit session starts.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIconId(initial?.iconId ?? null);
    setAutoIcon(null);
    setDraftIconPresentation(null);
    manualIconRef.current = false;
    requestedEmojiRef.current = "";
    setAssignedMemberId(
      initial?.assignedMemberId ?? initial?.assignedMember?.id ?? null,
    );
    setChannelId(initial?.telegramChannelId ?? "");
    setClient(initial?.advertiser ?? null);
    setIsClient(initial?.isClient ?? defaultIsClient);
    setIsLeads(initial?.isLeads ?? defaultIsLeads);
    setLeadTypes(initial?.leadTypes ?? []);
    setTitleValue(initial?.title ?? "");
    setPostAnswer({
      post: postFromPromo(initial),
      answer: promoPostAnswer(initial),
    });
    // Existing promos should open with their creative visible for a quick
    // preview. Keep the editor collapsed for a brand-new promo.
    setPostEditorExpanded(Boolean(initial));
    setError("");
  }, [initial, open, defaultIsClient, defaultIsLeads]);

  const draftValue = useMemo<PromoModalDraft>(
    () => ({
      iconId,
      assignedMemberId,
      channelId,
      client,
      isClient,
      isLeads,
      leadTypes,
      title: titleValue,
      post,
      ...(v2 ? { postChoice: answer } : {}),
    }),
    [
      answer,
      v2,
      assignedMemberId,
      channelId,
      client,
      iconId,
      isClient,
      isLeads,
      leadTypes,
      post,
      titleValue,
    ],
  );
  const draftPreview = useMemo(
    () => ({
      title: titleValue || (t?.("ads.promo_draft_untitled") ?? "Untitled promo"),
      icon:
        draftIconPresentation ??
        iconToResolvedEmoji(autoIcon) ??
        (iconId === initial?.iconId
          ? (initial?.iconPresentation ?? iconToResolvedEmoji(initial?.icon))
          : null),
    }),
    [
      autoIcon,
      draftIconPresentation,
      iconId,
      initial?.icon,
      initial?.iconId,
      initial?.iconPresentation,
      titleValue,
      t,
    ],
  );
  const restoreDraft = useCallback(
    (
      draft: PromoModalDraft,
      storedDraft?: WorkspaceFormDraft<PromoModalDraft>,
    ) => {
      setIconId(draft.iconId ?? null);
      setAutoIcon(null);
      setDraftIconPresentation(storedDraft?.preview?.icon ?? null);
      manualIconRef.current = Boolean(draft.iconId);
      setAssignedMemberId(draft.assignedMemberId);
      setChannelId(draft.channelId);
      setClient(draft.client ?? null);
      setIsClient(draft.isClient);
      setIsLeads(draft.isLeads ?? false);
      setLeadTypes(draft.leadTypes ?? []);
      setTitleValue(draft.title);
      setPostAnswer({
        post: draft.post,
        answer: draft.postChoice ?? promoPostAnswer(),
      });
      setError("");
    },
    [],
  );
  const drafts = useWorkspaceModalDrafts<PromoModalDraft>({
    namespace: botAdsScope ? `bot-ads:${botAdsScope}:promo` : "ads:promo:draft",
    workspaceId: selectedWorkspaceDraftScope(),
    schemaVersion: 1,
    open,
    enabled: !initial,
    value: draftValue,
    preview: draftPreview,
    createInitialValue: () =>
      emptyPromoModalDraft(defaultIsClient, defaultIsLeads),
    normalize: normalizePromoModalDraft,
    onRestore: restoreDraft,
    isMeaningful: isMeaningfulPromoModalDraft,
  });

  const connectionQuery = useQuery({
    queryKey: ["telegram-system-bot", "connection"],
    queryFn: telegramSystemBotApi.connection,
    enabled: open || (!initial && !botAdsScope && hasWaitingPromoBatch(selectedWorkspaceDraftScope())),
    staleTime: 30_000,
  });
  const selectedChannel = channels.find((channel) => channel.id === channelId);
  // Promos saved before invite links were removed may still carry a
  // `{{invite_link}}` placeholder; their old saved link fills it.
  const postWithLegacyLink = initial?.defaultInviteLink?.url
    ? renderPromoInviteLink(post, initial.defaultInviteLink.url)
    : post;

  const botFlow = useTelegramSystemBotPostFlow({
    mode: "single",
    recoveryKey: botAdsScope ? `bot-promo:${botAdsScope}` : "promo-form",
    importContext: "Promo",
    workspaceId: connectionQuery.data?.currentWorkspaceId,
    botUsername: connectionQuery.data?.botUsername,
    enabled: open && !v2,
    onImported: async (draft) => {
      const importedTitle =
        extractAutoPrefilledPostTitle(draft.title)?.title ?? draft.title.trim();
      setTitleValue((current) => current.trim() || importedTitle);
      setPost({
        text: draft.text,
        plainText: draft.plainText,
        formattedHtml: draft.formattedHtml,
        imageUrls: draft.imageUrls,
        mediaItems: normalizeTelegramPostMediaItems(
          draft.mediaItems,
          draft.imageUrls,
        ),
        buttonRows: draft.buttonRows,
      });
      setPostEditorExpanded(true);
      const importedEmoji = extractFirstEmoji(draft.text);
      if (importedEmoji && !manualIconRef.current && !iconId) {
        requestedEmojiRef.current = importedEmoji;
        const catalog = emojiIcons.find((item) => item.emoji === importedEmoji);
        const icon = await iconsApi.createEmoji({
          emoji: importedEmoji,
          name: catalog?.name ?? `Promo ${importedEmoji}`,
        });
        if (!manualIconRef.current) {
          setAutoIcon(icon);
          setIconId(icon.id);
        }
      }
    },
    previewDraft: {
      title: titleValue.trim() || "Promo",
      ...postWithLegacyLink,
      plainText: postWithLegacyLink.plainText ?? undefined,
      formattedHtml: postWithLegacyLink.formattedHtml ?? undefined,
    },
    errorCopy: {
      start: t?.("ads.promo_error_import"),
      active: t?.("ads.promo_error_active"),
      cancel: t?.("ads.promo_error_cancel"),
      read: t?.("ads.promo_error_read") ??
        "Could not load the forwarded promo from the bot. Finish any active import and try again.",
      preview: t?.("ads.promo_error_send") ?? "Could not send the promo to the system bot.",
    },
  });
  const batch = usePromoBatch({
    open,
    available: !initial && !botAdsScope,
    workspaceId: connectionQuery.data?.currentWorkspaceId,
    botUsername: connectionQuery.data?.botUsername,
  });
  const resetBotFlow = botFlow.reset;

  useEffect(() => {
    if (!open) void resetBotFlow();
  }, [open, resetBotFlow]);

  const firstPostEmoji = extractFirstEmoji(post.text);
  const { mutate: createAutoEmoji } = useMutation({
    mutationFn: (emoji: string) => {
      const catalog = emojiIcons.find((item) => item.emoji === emoji);
      return iconsApi.createEmoji({
        emoji,
        name: catalog?.name ?? `Promo ${emoji}`,
      });
    },
    onSuccess: (icon) => {
      if (manualIconRef.current) return;
      setAutoIcon(icon);
      setIconId(icon.id);
    },
  });
  useEffect(() => {
    if (
      !open ||
      iconId ||
      manualIconRef.current ||
      !firstPostEmoji ||
      requestedEmojiRef.current === firstPostEmoji
    )
      return;
    requestedEmojiRef.current = firstPostEmoji;
    createAutoEmoji(firstPostEmoji);
  }, [createAutoEmoji, firstPostEmoji, iconId, open]);

  const sendToBot = async () => {
    setError("");
    await botFlow.send();
  };

  const startBotImport = async () => {
    await botFlow.startImport();
  };

  /** The server refuses a promo of a bot without a post; a saved post would be erased. */
  const postNeeded =
    Boolean(botAdsScope) ||
    Boolean(
      initial &&
      hasPost(promoPostValue(postFromPromo(initial), promoPostAnswer(initial)).draft),
    );
  const settings = () => ({
    ...(botAdsScope || !v2
      ? { telegramChannelId: channelId || null }
      : promoPayloadOwner({
          isClient,
          isLeads,
          leadTypes,
          channelId,
          client,
          initial,
        })),
    assignedMemberId,
    ...(botAdsScope ? {} : { isClient }),
  });
  const submit = async () => {
    if (saving) return;
    // The bot names each promo of a batch after its own post.
    if (batch.on) {
      await batch.start(settings());
      return;
    }
    if (!titleValue.trim()) return;
    if (v2 && postNeeded && !hasPost(promoPostValue(post, answer).draft)) {
      setError(t?.("postChoice.empty") ?? "Add text, a photo or a video.");
      return;
    }
    const mediaItems = normalizeTelegramPostMediaItems(
      post.mediaItems,
      post.imageUrls,
    );
    try {
      await onSubmit({
        ...settings(),
        iconId,
        title: titleValue.trim(),
        text: post.text,
        plainText: post.plainText,
        formattedHtml: post.formattedHtml,
        imageData: telegramPostPhotoUrls(mediaItems)[0],
        imageUrls: telegramPostPhotoUrls(mediaItems),
        mediaItems,
        buttonRows: post.buttonRows,
        ...(v2 && !postNeeded ? promoPostPlan(post, answer, initial) : {}),
      });
      drafts.clearCurrentDraft();
    } catch {
      setError(
        t?.("ads.promo_error_save") ??
          "Could not save the promo. Your draft is still available.",
      );
    }
  };

  const close = () => {
    // The settings went to the bot, so the draft has done its work, unless it holds a post or another promo.
    if (batch.stage !== "form" && !batch.formReused && !hasPromoPostContent(post)) drafts.clearCurrentDraft();
    // Closing the form ends the wait, so a draft kept only for that post is empty again.
    if (
      answer.asked &&
      !isMeaningfulPromoModalDraft({
        ...draftValue,
        postChoice: { ...answer, asked: false },
      })
    )
      drafts.clearCurrentDraft();
    onClose();
  };

  return (
    <>
      <PromoFormView
        open={open}
        modalTitle={title}
        botAds={Boolean(botAdsScope)}
        saving={saving}
        initial={initial}
        batch={batch}
        channels={channels}
        pendingDrafts={drafts.pendingDrafts}
        iconId={iconId}
        icon={
          draftIconPresentation ??
          autoIcon ??
          (iconId === initial?.iconId
            ? (initial.iconPresentation ?? initial.icon ?? null)
            : null)
        }
        assignedMemberId={assignedMemberId}
        channelId={channelId}
        client={client}
        onClientPick={setClient}
        isClient={isClient}
        isLeads={isLeads}
        leadTypes={leadTypes}
        onLeadTypesChange={setLeadTypes}
        postChoice={
          v2 ? (
            <PromoPostChoice
              owner={initial?.id ?? drafts.currentDraft?.id ?? "new"}
              scope={botAdsScope ? `bot-promo:${botAdsScope}` : "promo-form"}
              needed={postNeeded}
              value={promoPostValue(post, answer)}
              rendered={postWithLegacyLink}
              title={titleValue}
              channel={selectedChannel}
              connection={connectionQuery.data}
              connectionLoading={connectionQuery.isLoading}
              onChange={(update) =>
                setPostAnswer((current) =>
                  fromPromoPostValue(
                    update(promoPostValue(current.post, current.answer)),
                  ),
                )
              }
              onAsk={() =>
                setPostAnswer((current) => ({
                  ...current,
                  answer: { ...current.answer, asked: true },
                }))
              }
              onBotTitle={(imported) =>
                setTitleValue((current) => current.trim() || imported)
              }
              below={(stopWaiting) => (
                <PromoLinkReplace
                  post={post}
                  onChange={(next) => {
                    stopWaiting();
                    setPost(next);
                  }}
                />
              )}
            />
          ) : undefined
        }
        post={post}
        renderedPost={postWithLegacyLink}
        selectedChannel={selectedChannel}
        postEditorExpanded={postEditorExpanded}
        botConnected={Boolean(connectionQuery.data?.connected)}
        botConnectionLoading={connectionQuery.isLoading}
        importStatus={botFlow.importStatus}
        sendStatus={botFlow.sendStatus}
        dots={botFlow.dots}
        botError={botFlow.error || undefined}
        error={error}
        titleValue={titleValue}
        onClose={close}
        onContinueDraft={(draft) => {
          drafts.continueDraft(draft);
          setPostEditorExpanded(false);
        }}
        onDeleteDraft={drafts.deleteDraft}
        onCreateDraft={() => {
          drafts.createNewDraft();
          setPostEditorExpanded(false);
        }}
        onIconChange={(value, presentation) => {
          manualIconRef.current = true;
          setAutoIcon(null);
          setDraftIconPresentation(presentation ?? null);
          setIconId(value);
        }}
        onTitleChange={setTitleValue}
        onChannelChange={setChannelId}
        onMemberChange={(value) => setAssignedMemberId(value || null)}
        onCategoryChange={(category) => {
          setIsClient(category === "client");
          setIsLeads(category === "leads");
        }}
        onToggleEditor={() => setPostEditorExpanded((expanded) => !expanded)}
        onImport={() => void startBotImport()}
        onPreviewTextChange={(text) =>
          setPost((current) => ({
            ...current,
            text,
            plainText: undefined,
            formattedHtml: undefined,
          }))
        }
        onPostChange={setPost}
        onSend={() => void sendToBot()}
        onSubmit={() => void submit()}
      />
    </>
  );
}
