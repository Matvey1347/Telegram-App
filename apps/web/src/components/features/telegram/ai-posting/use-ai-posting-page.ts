import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DEFAULT_TELEGRAM_AI_POSTING_SEARCH_PERCENT, telegramAiPostingImageSourceUrls, type ResolvedEmoji } from "@telegram-system/shared";
import { api, telegramChannelsApi } from "@/lib/api";
import type { TelegramChannelSelectOption } from "@/lib/api-types/telegram/telegram-channels";
import { telegramAiPostingKeys, telegramChannelKeys, telegramPostKeys, workspaceKeys } from "@/lib/query-keys";
import { useI18n } from "@/providers/i18n-provider";
import { appendChannelEndingSignature, type ChannelEndingSignatureSource } from "./channel-ending-signature";
import { useEndingEmojiPacks } from "./use-ending-emoji-packs";
import { DEFAULT_AI_POSTING_LENGTHS, type AiPostingLength, type AiPostingRubric, type AiPostingSphere } from "./ai-posting-content-model";
import { appendAiPostingImageFeedback, normalizeAiPostingMediaPreferences, type AiPostingMediaPreference } from "./ai-posting-media-preferences";

export type Config = {
  language: string;
  topic: string;
  style?: string;
  visualStyle?: string;
  visualVariety?: boolean;
  sphereWeights?: Record<string, number>;
  audience: string;
  historyMode: string;
  historyFrom: string;
  variedLength: boolean;
  editorialRotation?: { lengthId: string; rubricId?: string; visualDirection?: string }[];
  emojiPolicy: "start" | "end" | "contextual";
  ending: string;
  hashtags: string;
  singleSourceFooter?: boolean;
  imageMode: string;
  hybridSearchPercent?: number;
  imageSearchSources?: string[];
  mediaPreferences?: AiPostingMediaPreference[];
  spheres: AiPostingSphere[];
  rubrics: AiPostingRubric[];
  lengths: AiPostingLength[];
  imageAvoidances?: string[];
  useChannelAvatarInMedia: boolean;
  channelAvatarWatermarkSize: number;
  channelAvatarWatermarkOpacity: number;
  channelAvatarWatermarkGlass?: boolean;
  channelAvatarWatermarkLook?: string;
  channelAvatarWatermarkX?: number;
  channelAvatarWatermarkY?: number;
  autopilotStockTarget?: number;
  autopilotStockOnly?: boolean;
  autopilotCoverageDays?: number;
  autopilotScheduleViaBot?: boolean;
};
const initial: Config = {
  language: "",
  topic: "",
  audience: "",
  historyMode: "all",
  historyFrom: "",
  variedLength: true,
  emojiPolicy: "contextual",
  ending: "",
  hashtags: "disabled",
  imageMode: "hybrid",
  hybridSearchPercent: DEFAULT_TELEGRAM_AI_POSTING_SEARCH_PERCENT,
  mediaPreferences: [],
  spheres: [],
  rubrics: [],
  lengths: DEFAULT_AI_POSTING_LENGTHS,
  imageAvoidances: [],
  useChannelAvatarInMedia: false,
  channelAvatarWatermarkSize: 12,
  channelAvatarWatermarkOpacity: 100,
  channelAvatarWatermarkGlass: true,
  channelAvatarWatermarkLook: "auto",
};
function comparableConfig(value?: Config): Config {
  const config = value ?? initial;
  return {
    language: config.language ?? "",
    topic: config.topic ?? "",
    style: config.style ?? "",
    visualStyle: config.visualStyle ?? "",
    visualVariety: config.visualVariety ?? false,
    sphereWeights: Object.fromEntries(Object.entries(config.sphereWeights ?? {}).sort()),
    audience: config.audience ?? "",
    historyMode: config.historyMode ?? "all",
    historyFrom: config.historyFrom ?? "",
    variedLength: config.variedLength ?? true,
    editorialRotation: config.editorialRotation ?? [],
    emojiPolicy: config.emojiPolicy ?? "contextual",
    ending: config.ending ?? "",
    hashtags: config.hashtags ?? "disabled",
    singleSourceFooter: config.singleSourceFooter ?? false,
    imageMode: config.imageMode ?? "hybrid",
    imageSearchSources: telegramAiPostingImageSourceUrls(config.imageSearchSources),
    hybridSearchPercent: config.hybridSearchPercent ?? DEFAULT_TELEGRAM_AI_POSTING_SEARCH_PERCENT,
    mediaPreferences: normalizeAiPostingMediaPreferences(config),
    spheres: config.spheres ?? [],
    rubrics: config.rubrics ?? [],
    lengths: config.lengths ?? DEFAULT_AI_POSTING_LENGTHS,
    imageAvoidances: config.imageAvoidances ?? [],
    useChannelAvatarInMedia: config.useChannelAvatarInMedia ?? false,
    autopilotScheduleViaBot: config.autopilotScheduleViaBot === true,
    channelAvatarWatermarkSize: config.channelAvatarWatermarkSize ?? 12,
    channelAvatarWatermarkOpacity: config.channelAvatarWatermarkOpacity ?? 100,
    channelAvatarWatermarkGlass: config.channelAvatarWatermarkGlass !== false,
    channelAvatarWatermarkLook: config.channelAvatarWatermarkLook ?? "auto",
    channelAvatarWatermarkX: config.channelAvatarWatermarkX ?? 100,
    channelAvatarWatermarkY: config.channelAvatarWatermarkY ?? 100,
  };
}
export function isAiPostingConfigDirty(current?: Config, saved?: Config) {
  return (
    JSON.stringify(comparableConfig(current)) !==
    JSON.stringify(comparableConfig(saved))
  );
}
export const aiPostingSettingsKey = telegramAiPostingKeys.settings;
export type SettingsResponse = {
  mediaPreferenceIcons?: Record<string, ResolvedEmoji>;
  channel?: ChannelEndingSignatureSource & { id: string; photoUrl?: string | null };
  configuration: Config;
  mode: "TEST" | "REVIEW";
  draftExpirationDays: number;
  configured: boolean;
  configurationVersion: number;
  detectedLanguage: string;
};


export type AiPostingPageProps = {
  viewNavigation?: ReactNode;
  channelId: string;
  channelTitle: string;
  captionLengthMax?: number;
  messageLengthMax?: number;
};

/** State, queries and saving of one channel's AI posting settings, shared by both designs. */
export function useAiPostingPage({ channelId, channelTitle: selectedChannelTitle }: AiPostingPageProps) {
  const client = useQueryClient();
  const [configs, setConfigs] = useState<Record<string, Config>>({});
  const { t } = useI18n();
  const [endingEditorOpen, setEndingEditorOpen] = useState(false);
  const [endingDraft, setEndingDraft] = useState("");
  const [endingEmojiPacksOpen, setEndingEmojiPacksOpen] = useState(false);
  const settings = useQuery<SettingsResponse>({
    queryKey: aiPostingSettingsKey(channelId),
    queryFn: async () =>
      (await api.get<SettingsResponse>(`/telegram-channels/${channelId}/ai-posting`)).data,
    enabled: Boolean(channelId),
  });
  const settingsChannel = settings.data?.channel;
  const channelTitle = settingsChannel?.id === channelId && typeof settingsChannel.title === "string"
    ? settingsChannel.title.trim() || selectedChannelTitle
    : selectedChannelTitle;
  const cachedChannelPhotoUrl =
    client
      .getQueryData<TelegramChannelSelectOption[]>(
        telegramChannelKeys.select({
          canPostMessagesOnly: true,
          owned: true,
        }),
      )
      ?.find((channel) => channel.id === channelId)?.photoUrl ?? null;
  const config = configs[channelId] ?? settings.data?.configuration ?? initial;
  const baseEnding = appendChannelEndingSignature("", {
    ...settingsChannel,
    title: channelTitle,
  });
  const effectiveEnding = config.ending.trim() || baseEnding;
  const endingPreview =
    config.hashtags === "ending_inline" && effectiveEnding
      ? `${effectiveEnding} | #хэштег`
      : effectiveEnding;
  const endingEmojiPacks = useQuery({
    queryKey: workspaceKeys.telegramCustomEmojiPacks(),
    queryFn: () => telegramChannelsApi.customEmojiPacks(),
    enabled:
      /!\[[^\]\n]*\]\(tg:\/\/emoji\?id=\d+\)/.test(effectiveEnding) ||
      endingEmojiPacksOpen ||
      endingEditorOpen,
  });
  const endingEmoji = useEndingEmojiPacks(
    effectiveEnding,
    endingEmojiPacks.data?.packs,
  );
  const effectiveConfig = {
    ...config,
    mediaPreferences: normalizeAiPostingMediaPreferences(config),
  };
  const save = useMutation({
    onMutate: (configuration?: Config) => ({
      channelId,
      local: configs[channelId],
      configuration,
    }),
    mutationFn: async (configuration?: Config) =>
      (
        await api.put(`/telegram-channels/${channelId}/ai-posting`, {
          configuration: configuration ?? effectiveConfig,
          expectedConfigurationVersion: settings.data?.configurationVersion,
        })
      ).data,
    onSuccess: async (_result, _variables, snapshot) => {
      if (!snapshot) return;
      await client.invalidateQueries({ queryKey: telegramPostKeys.managedLists(snapshot.channelId) });
      await client.invalidateQueries(
        { queryKey: aiPostingSettingsKey(snapshot.channelId) },
        { throwOnError: true },
      );
      setConfigs((current) => {
        if (current[snapshot.channelId] !== snapshot.local) return current;
        const next = { ...current };
        delete next[snapshot.channelId];
        return next;
      });
    },
  });
  const patch = (value: Partial<Config>) =>
    setConfigs((current) => ({
      ...current,
      [channelId]: { ...(current[channelId] ?? config), ...value },
    }));
  // Saves the rule alone: other unsaved edits stay local until the owner presses Save.
  const rememberImageRule = async (value: string) => {
    const saved = settings.data?.configuration;
    if (!saved) return;
    const mediaPreferences = appendAiPostingImageFeedback(
      { ...saved, mediaPreferences: normalizeAiPostingMediaPreferences(saved) },
      value,
    );
    if (!mediaPreferences) return;
    const local = configs[channelId];
    await save.mutateAsync({ ...saved, mediaPreferences });
    if (!local) return;
    setConfigs((current) => {
      const draft = current[channelId] ?? local;
      return {
        ...current,
        [channelId]: {
          ...draft,
          mediaPreferences: appendAiPostingImageFeedback(
            { ...draft, mediaPreferences: normalizeAiPostingMediaPreferences(draft) },
            value,
          ) ?? draft.mediaPreferences,
        },
      };
    });
  };
  const settingsReady =
    Boolean(settings.data) &&
    !isAiPostingConfigDirty(effectiveConfig, settings.data?.configuration) &&
    !save.isPending;
  const dirty = isAiPostingConfigDirty(effectiveConfig, settings.data?.configuration);
  return {
    client, t, configs, setConfigs, settings, settingsChannel, channelTitle, cachedChannelPhotoUrl,
    config, effectiveConfig, baseEnding, effectiveEnding, endingPreview, endingEmojiPacks, endingEmoji,
    endingEditorOpen, setEndingEditorOpen, endingDraft, setEndingDraft, endingEmojiPacksOpen,
    setEndingEmojiPacksOpen, save, patch, rememberImageRule, settingsReady, dirty,
  };
}
export type AiPostingPageModel = ReturnType<typeof useAiPostingPage>;
