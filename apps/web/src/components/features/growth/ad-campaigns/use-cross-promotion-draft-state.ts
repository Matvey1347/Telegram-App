"use client";

import type { CreateSlot } from "@/hooks/use-create-request";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type {
  CrossPromotionPlacementPost,
  CrossPromotionPlan,
  CrossPromotionPlanKind,
  CrossPromotionTargetInput,
  ResolvedEmoji,
  TelegramSystemBotPostDraft,
  TelegramChannelNetworkOption,
} from "@telegram-system/shared";
import { authApi, type TelegramChannel } from "@/lib/api";
import {
  channelLocalDateKey,
  channelLocalTime,
} from "@/lib/features/growth/telegram-ad-sales";
import type { TelegramChannelScopeMode } from "@/components/features/telegram/telegram/telegram-channel-scope-selector";
import {
  useWorkspaceModalDrafts,
  type WorkspaceFormDraft,
} from "@/hooks/use-workspace-modal-drafts";
import { selectedWorkspaceDraftScope } from "@/lib/workspace-modal-drafts";
import { useOptionalBackgroundModal } from "@/providers/background-modal-provider";
import { withSavedAnswers } from "./mutual-promotion/v2/post-answer";
import { deferredOwnSide } from "./deferred-own-plan";
import { promotionDraftNamespace } from "./promotion-draft-namespace";
import {
  emptyCrossPromotionPost as emptyPost,
  hasMeaningfulCrossPromotionDraft,
  identifyRepeatedTargets,
  sameCrossPromotionDraftValue,
  normalizeCrossPromotionModalDraft,
  placementSettingsFromStored,
  type CrossPromotionModalDraft,
  type AdditionalCrossPromotionPublisherPost,
  type MainPublication,
  type PostAnswer,
} from "./cross-promotion-plan-draft";
import type { CrossPromotionPlacementSettingsValue } from "./cross-promotion-placement-settings";
import { useUiText } from "@/i18n/ui-text";

type CrossPromotionDefaults = Required<Pick<CrossPromotionModalDraft, "targets" | "publisherSettings" | "additionalPublisherPosts">>;

const emptySettings = (): CrossPromotionPlacementSettingsValue => ({
  formatIds: {},
  times: {},
});

export function useCrossPromotionDraftState({
  open,
  initial,
  kind,
  initialDraftId,
  slot,
  publisherDefaults,
  deferredRows = false,
}: {
  open: boolean;
  initial: CrossPromotionPlan | null;
  kind: CrossPromotionPlanKind;
  initialDraftId?: string | null;
  publisherDefaults?: {
    loading: boolean;
    networkOptionsState?: "refreshing" | "unavailable";
    networks: readonly TelegramChannelNetworkOption[];
    channels: readonly TelegramChannel[];
  };
  /** The channel and time, or only the day, a new promotion starts with. */
  slot?: CreateSlot | null;
  /** Shows deferred own exits as rows. Only for a window that names them when it saves, or a filled one stays open as well. */
  deferredRows?: boolean;
}) {
  const tx = useUiText();
  const [iconId, setIconId] = useState<string | null>(null);
  const [iconPresentation, setIconPresentation] =
    useState<ResolvedEmoji | null>(null);
  const [title, setTitle] = useState("");
  const [publisherMode, setPublisherMode] =
    useState<TelegramChannelScopeMode>("channels");
  const [publisherNetworkId, setPublisherNetworkId] = useState("");
  const [publisherIds, setPublisherIds] = useState<string[]>([]);
  const pendingNetworkDefault = useRef(false);
  const [startedFromDraftPicker, setStartedFromDraftPicker] = useState(false);
  const choosePublishers = useCallback((ids: string[]) => {
    if (ids !== publisherIds) pendingNetworkDefault.current = false;
    setPublisherIds(ids);
  }, [publisherIds]);
  const [partnerIds, setPartnerIds] = useState<string[]>([]);
  const [partnerAdvertiserId, setPartnerAdvertiserId] = useState<string | null>(
    null,
  );
  const [partnerContact, setPartnerContact] = useState("");
  const [partnerTelegram, setPartnerTelegram] = useState("");
  const [targets, setTargets] = useState<CrossPromotionTargetInput[]>([]);
  const [post, setPost] = useState<TelegramSystemBotPostDraft>(emptyPost);
  const [additionalPublisherPosts, setAdditionalPublisherPosts] = useState<
    AdditionalCrossPromotionPublisherPost[]
  >([]);
  const [date, setDate] = useState("");
  const [partnerDate, setPartnerDate] = useState("");
  const [mainPublication, setMainPublication] = useState<MainPublication>();
  const [time, setTime] = useState("10:00");
  /** A form started from nothing: its time is a placeholder until a person chooses one. Never true for anything saved. */
  const [timeOpen, setTimeOpen] = useState(false);
  /** The same for the day; a day the window was opened with is already chosen. */
  const [dayOpen, setDayOpen] = useState(false);
  const [publisherSettings, setPublisherSettings] = useState(emptySettings);
  const [partnerSettings, setPartnerSettings] = useState(emptySettings);
  const [outboundMode, setOutboundMode] = useState<"PROMO" | "CUSTOM">("PROMO");
  const [outboundPost, setOutboundPost] =
    useState<TelegramSystemBotPostDraft>(emptyPost);
  const [ownPostAnswer, setOwnPostAnswer] = useState<PostAnswer>();
  const [importedChannels, setImportedChannels] = useState<TelegramChannel[]>(
    [],
  );
  const [error, setError] = useState("");
  const meQuery = useQuery({
    queryKey: ["auth", "me", "cross-promotion"],
    queryFn: authApi.me,
    enabled: open,
    staleTime: 60_000,
  });
  const timezone = meQuery.data?.workspace.timezone || "Europe/Warsaw";
  // `filled` is what the window last wrote by itself into a field nobody had changed.
  const [{ openedWith }, setOpened] = useState<{
    openedWith?: CrossPromotionModalDraft["openedWith"];
    filled: Partial<CrossPromotionDefaults>;
  }>({ filled: {} });
  const exactSlot = Boolean(slot?.channelId), fromSlot = Boolean(slot);
  const restoreDraft = useCallback(
    (
      draft: CrossPromotionModalDraft,
      stored?: WorkspaceFormDraft<CrossPromotionModalDraft>,
    ) => {
      setIconId(draft.iconId ?? null);
      setIconPresentation(stored?.preview?.icon ?? null);
      setTitle(draft.title);
      setPublisherMode(draft.publisherMode ?? "channels");
      setPublisherNetworkId(draft.publisherNetworkId ?? "");
      setPublisherIds(draft.publisherIds);
      setPartnerIds(draft.partnerIds);
      setPartnerAdvertiserId(draft.partnerAdvertiserId ?? null);
      setPartnerContact(draft.partnerContact ?? "");
      setPartnerTelegram(draft.partnerTelegram ?? "");
      setTargets(identifyRepeatedTargets(draft.targets));
      setPost(draft.post);
      setAdditionalPublisherPosts(draft.additionalPublisherPosts ?? []);
      setMainPublication(draft.mainPublication);
      setDate(draft.date);
      setPartnerDate(draft.partnerDate ?? draft.date);
      setTime(draft.time);
      setTimeOpen(!stored && !exactSlot);
      setDayOpen(!stored && !fromSlot);
      setPublisherSettings(draft.publisherSettings ?? emptySettings());
      setPartnerSettings(draft.partnerSettings ?? emptySettings());
      setOutboundMode(draft.outboundMode ?? "PROMO");
      setOutboundPost(draft.outboundPost ?? emptyPost());
      setOwnPostAnswer(draft.ownPostAnswer);
      setImportedChannels(draft.importedChannels);
      setOpened(({ filled }) => ({ openedWith: draft.openedWith, filled }));
      setError("");
    },
    [exactSlot, fromSlot],
  );
  useEffect(() => {
    if (!open || !initial) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const initialPost = initial?.publicationPost as
        | CrossPromotionPlacementPost
        | undefined;
      const persistedDraft = (
        initialPost as
          | (CrossPromotionPlacementPost & { formDraft?: unknown })
          | undefined
      )?.formDraft;
      const savedDraft = normalizeCrossPromotionModalDraft(persistedDraft);
      if (savedDraft) {
        restoreDraft(withSavedAnswers(savedDraft));
        return;
      }
      const publisherPlacements = initialPost?.publisherPlacements ?? [];
      const partnerPlacements = initialPost?.partnerPlacements ?? [];
      const firstScheduledAt =
        publisherPlacements[0]?.scheduledAt ??
        partnerPlacements[0]?.scheduledAt ?? initial.scheduledAt;
      const instant = firstScheduledAt
        ? new Date(firstScheduledAt)
        : new Date(Date.now() + 86_400_000);
      const partnerInstant = partnerPlacements[0]?.scheduledAt
        ? new Date(partnerPlacements[0].scheduledAt)
        : instant;
      setIconId(initialPost?.iconId ?? null);
      setIconPresentation(null);
      setTitle(initial?.title ?? "");
      setPublisherMode("channels");
      setPublisherNetworkId("");
      setPublisherIds(initial?.publisherChannelIds ?? []);
      setPartnerIds(initial?.partnerChannelIds ?? []);
      setPartnerAdvertiserId(initial?.advertiserId ?? null);
      setPartnerContact(
        initial?.advertiser?.telegramUsername ??
          initial?.advertiser?.displayName ??
          "",
      );
      setPartnerTelegram(
        initial?.advertiser?.telegramUsername ??
          initial?.partnerTelegramUsername ??
          "",
      );
      const initialTargets = initial?.targets ?? [];
      if (kind === "OWN_CHANNELS") {
        const targetsByChannel = new Map<string, CrossPromotionTargetInput>();
        for (const target of initialTargets) {
          const previous = targetsByChannel.get(target.telegramChannelId);
          const base = previous ?? { ...target, inviteLinkId: "", publisherChannelId: undefined };
          if (target.publisherChannelId) {
            const result = initial?.targetResults?.find((item) => item.inviteLinkId === target.inviteLinkId);
            if (result?.inviteLinkUrl) {
              base.publisherInviteLinks = {
                ...base.publisherInviteLinks,
                [target.publisherChannelId]: { id: target.inviteLinkId, url: result.inviteLinkUrl },
              };
            }
          } else {
            base.inviteLinkId = target.inviteLinkId;
          }
          targetsByChannel.set(target.telegramChannelId, base);
        }
        setTargets([...targetsByChannel.values()]);
      } else setTargets(identifyRepeatedTargets(initialTargets));
      const storedPublications = initialPost?.publisherPublications ?? [];
      setPost(
        { ...emptyPost(), ...(initialPost?.ownSourcePost ?? storedPublications[0]?.post ?? initial?.publicationPost) },
      );
      setAdditionalPublisherPosts(
        (kind === "OWN_CHANNELS" ? [] : storedPublications.slice(1)).map((publication) => ({
          id: publication.id,
          post: publication.post,
          settings: placementSettingsFromStored(
            publication.placements,
            timezone,
          ),
        })),
      );
      // A promotion without own posts keeps its exits as debts: the form shows them, not an empty post.
      const deferred = deferredRows ? deferredOwnSide(initial, timezone) : null;
      if (deferred) {
        setPost(deferred.post);
        setAdditionalPublisherPosts(deferred.additionalPublisherPosts ?? []);
      }
      setMainPublication(deferred?.mainPublication);
      setDate(deferred?.date ?? channelLocalDateKey(instant, timezone));
      setPartnerDate(channelLocalDateKey(partnerInstant, timezone));
      setTime(deferred?.time ?? channelLocalTime(instant, timezone));
      const publisherStored = placementSettingsFromStored(
        publisherPlacements,
        timezone,
      );
      const partnerStored = placementSettingsFromStored(
        partnerPlacements,
        timezone,
      );
      setPublisherSettings(deferred?.publisherSettings ?? publisherStored);
      setPartnerSettings(partnerStored);
      setOutboundMode(initialPost?.partnerPostSource ?? "PROMO");
      setOutboundPost(initialPost?.partnerPublicationPost ?? emptyPost());
      setOwnPostAnswer(undefined);
      setImportedChannels([]);
      setError("");
    });
    return () => {
      cancelled = true;
    };
  }, [deferredRows, initial, open, restoreDraft, timezone]);

  const draftValue = useMemo<CrossPromotionModalDraft>(
    () => ({
      iconId,
      title,
      publisherMode,
      publisherNetworkId,
      publisherIds,
      partnerIds,
      partnerAdvertiserId,
      partnerContact,
      partnerTelegram,
      targets,
      post,
      additionalPublisherPosts,
      mainPublication,
      date,
      partnerDate,
      time,
      publisherSettings,
      partnerSettings,
      outboundMode,
      outboundPost,
      ownPostAnswer,
      importedChannels,
    }),
    [
      date,
      iconId,
      importedChannels,
      mainPublication,
      outboundMode,
      outboundPost,
      ownPostAnswer,
      partnerAdvertiserId,
      partnerContact,
      partnerDate,
      partnerIds,
      partnerSettings,
      partnerTelegram,
      post,
      publisherIds,
      publisherMode,
      publisherNetworkId,
      publisherSettings,
      targets,
      time,
      title,
      additionalPublisherPosts,
    ],
  );
  const storedValue = useMemo(
    () => (openedWith ? { ...draftValue, openedWith } : draftValue),
    [draftValue, openedWith],
  );
  const meaningful = hasMeaningfulCrossPromotionDraft(storedValue);
  /**
   * A value the window fills in by itself. Over a field nobody changed it becomes part of what the window opened with.
   * That also covers the window's own earlier write, which can run before the form is restored. A field with the
   * person's edit is neither of these, so nothing written over it later counts as the window's.
   */
  const applyDefault = <K extends keyof CrossPromotionDefaults>(field: K, before: CrossPromotionDefaults[K], after: CrossPromotionDefaults[K]) => {
    setOpened((current) => {
      const untouched = !current.openedWith
        || sameCrossPromotionDraftValue(before, current.openedWith[field])
        || sameCrossPromotionDraftValue(before, current.filled[field]);
      if (!untouched) return current;
      return {
        openedWith: current.openedWith && { ...current.openedWith, [field]: after },
        filled: { ...current.filled, [field]: after },
      };
    });
    const setters: { [Field in keyof CrossPromotionDefaults]: (value: CrossPromotionDefaults[Field]) => void } = {
      targets: setTargets, publisherSettings: setPublisherSettings, additionalPublisherPosts: setAdditionalPublisherPosts,
    };
    setters[field](after);
  };
  const canSeedDefaultNetwork = kind === "DIRECT_MUTUAL" && !initial && !initialDraftId;
  const refreshingDefault = canSeedDefaultNetwork && publisherDefaults?.networkOptionsState === "refreshing";
  const background = useOptionalBackgroundModal();
  const workspaceId = background?.workspaceId || selectedWorkspaceDraftScope();
  const namespace = promotionDraftNamespace(kind);
  const waitingForDefaultNetwork = refreshingDefault && (initialDraftId !== undefined || !startedFromDraftPicker);
  const emptyDraft = useCallback((): CrossPromotionModalDraft => {
    const instant = slot?.channelId ? new Date(slot.at) : new Date(Date.now() + 86_400_000);
    const day = slot?.channelId === null ? slot.day : channelLocalDateKey(instant, timezone);
    const network = canSeedDefaultNetwork && !publisherDefaults?.networkOptionsState
      ? publisherDefaults?.networks.find((option) => option.isDefaultForVp)
      : undefined;
    const available = network && new Set(publisherDefaults?.channels
      .filter((channel) => channel.adminLinks?.length && channel.isActive !== false && !channel.archivedAt)
      .map(({ id }) => id));
    const defaultPublisherIds = network?.channels.filter(({ id }) => available?.has(id)).map(({ id }) => id) ?? [];
    const empty: CrossPromotionModalDraft = {
      iconId: null,
      title: "",
      publisherMode: "channels",
      publisherNetworkId: "",
      // The channel of a calendar place grows to the default network if it belongs to it.
      publisherIds: slot?.channelId && !defaultPublisherIds.includes(slot.channelId) ? [slot.channelId] : defaultPublisherIds,
      partnerIds: [],
      partnerAdvertiserId: null,
      partnerContact: "",
      partnerTelegram: "",
      targets: [],
      post: emptyPost(),
      additionalPublisherPosts: [],
      date: day,
      partnerDate: day,
      time: channelLocalTime(instant, timezone),
      publisherSettings: emptySettings(),
      partnerSettings: emptySettings(),
      outboundMode: "PROMO",
      outboundPost: emptyPost(),
      importedChannels: [],
    };
    return slot || refreshingDefault || defaultPublisherIds.length ? { ...empty, openedWith: empty } : empty;
  }, [slot, timezone, canSeedDefaultNetwork, refreshingDefault, publisherDefaults]);
  const localDrafts = useWorkspaceModalDrafts<CrossPromotionModalDraft>({
    namespace,
    workspaceId,
    schemaVersion: 1,
    initialDraftId,
    // The automatic draft picker opens above the loading step while networks refresh.
    open: open && !meQuery.isLoading && !publisherDefaults?.loading && (!refreshingDefault || initialDraftId === undefined),
    enabled: !initial,
    value: storedValue,
    preview: { title: title || tx("Untitled placement"), icon: iconPresentation },
    createInitialValue: emptyDraft,
    normalize: normalizeCrossPromotionModalDraft,
    onRestore: (draft, stored) => {
      pendingNetworkDefault.current = refreshingDefault && !stored;
      setStartedFromDraftPicker(Boolean(stored));
      restoreDraft(draft, stored);
    },
    isMeaningful: hasMeaningfulCrossPromotionDraft,
  });

  const drafts = {
    ...localDrafts,
    createNewDraft: () => {
      localDrafts.createNewDraft();
      setStartedFromDraftPicker(true);
    },
  };

  useEffect(() => {
    if (!open || !canSeedDefaultNetwork) {
      pendingNetworkDefault.current = false;
      return;
    }
    if (refreshingDefault || !pendingNetworkDefault.current) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled || !pendingNetworkDefault.current) return;
      pendingNetworkDefault.current = false;
      const { publisherIds: ids } = emptyDraft();
      if (!ids.length) return;
      setPublisherIds(ids);
      setOpened((current) => ({
        ...current,
        openedWith: current.openedWith && { ...current.openedWith, publisherIds: ids },
      }));
    });
    return () => { cancelled = true; };
  }, [open, canSeedDefaultNetwork, refreshingDefault, emptyDraft]);

  return {
    waitingForDefaultNetwork,
    iconId,
    setIconId,
    iconPresentation,
    setIconPresentation,
    title,
    publisherMode,
    setPublisherMode,
    publisherNetworkId,
    setPublisherNetworkId,
    publisherIds,
    setPublisherIds: choosePublishers,
    partnerIds,
    setPartnerIds,
    partnerAdvertiserId,
    setPartnerAdvertiserId,
    partnerContact,
    setPartnerContact,
    partnerTelegram,
    setPartnerTelegram,
    targets,
    setTargets,
    post,
    setPost,
    additionalPublisherPosts,
    setAdditionalPublisherPosts,
    date,
    setDate,
    partnerDate,
    mainPublication,
    setMainPublication,
    setPartnerDate,
    time,
    setTime,
    timeOpen: timeOpen && !initial,
    closeTime: () => setTimeOpen(false),
    dayOpen: dayOpen && !initial,
    closeDay: () => setDayOpen(false),
    publisherSettings,
    setPublisherSettings,
    partnerSettings,
    setPartnerSettings,
    outboundMode,
    setOutboundMode,
    outboundPost,
    setOutboundPost,
    ownPostAnswer,
    setOwnPostAnswer,
    importedChannels,
    setImportedChannels,
    error,
    setError,
    timezone,
    draftValue,
    meaningful,
    applyDefault,
    drafts,
  };
}
