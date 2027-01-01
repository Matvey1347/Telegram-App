"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Save, Pencil, RotateCcw } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ErrorState,
  Button,
  Card,
  CustomSelect,
  FormField,
  ToggleRow,
  Textarea,
  Modal,
} from "@/components/ui/primitives";
import { DateInput } from "@/components/ui/date-inputs";
import { telegramAiPostingKeys, telegramChannelKeys, telegramPostKeys } from "@/lib/query-keys";
import { api, telegramChannelsApi } from "@/lib/api";
import { AiPostingChannelAnalysis } from "./ai-posting-channel-analysis";
import { AiPostingSphereWeights } from "./ai-posting-sphere-weights";
import { appendChannelEndingSignature, storedChannelEnding } from "./channel-ending-signature";
import type { ChannelEndingSignatureSource } from "./channel-ending-signature";
import { useEndingEmojiPacks } from "./use-ending-emoji-packs";
import { aiPostingPreferenceIcons } from "./ai-posting-entity-icons";
import { AiPostingImagesSection } from "./ai-posting-images-section";
import { AiPostingTaxonomyEditor } from "./ai-posting-taxonomy-editor";
import {
  DEFAULT_AI_POSTING_LENGTHS,
  type AiPostingLength,
  type AiPostingRubric,
  type AiPostingSphere,
} from "./ai-posting-content-model";
import {
  appendAiPostingImageFeedback,
  normalizeAiPostingMediaPreferences,
  type AiPostingMediaPreference,
} from "./ai-posting-media-preferences";
import { AiPostingTestConsole } from "./ai-posting-test-console";
import { AiPostingReviewQueue } from "./ai-posting-review-queue";
import { AiPostingDailyBudget } from "./ai-posting-daily-budget";
import { AiPostingAutopilot } from "./ai-posting-autopilot";
import { useAppearance } from "@/providers/appearance-provider";
import { useI18n } from "@/providers/i18n-provider";
import { AiPostingSettingsTransfer } from "./ai-posting-settings-transfer";
import { RenderedPreviewText } from "@/components/features/telegram/telegram/telegram-post-preview-content";
import { TelegramPreviewChat, TelegramPreviewMessage } from "@/components/features/telegram/telegram/telegram-post-preview-chat";
import {
  AiPostingSettingsTabs,
  type AiPostingSettingsTab,
} from "./ai-posting-settings-tabs";
import { TelegramCustomEmojiPacksModal } from "../telegram/telegram-custom-emoji-packs-modal";
import { EditableTelegramPreviewText } from "../telegram/telegram-post-preview";
import { workspaceKeys } from "@/lib/query-keys";
import { DEFAULT_TELEGRAM_AI_POSTING_SEARCH_PERCENT, telegramAiPostingImageSourceUrls, type ResolvedEmoji } from "@telegram-system/shared";
import type { TelegramChannelSelectOption } from "@/lib/api-types/telegram/telegram-channels";
import { useUiText } from "@/i18n/ui-text";

const BOT_PREVIEW_MESSAGE_LIMIT = 4_096;

type Config = {
  aiDailyBudget?: string | null;
  aiDailyBudgetEnabled?: boolean;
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
    aiDailyBudget: config.aiDailyBudget ?? null,
    aiDailyBudgetEnabled: config.aiDailyBudgetEnabled === true,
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
/** The new design hides this choice: without the field the server keeps the saved one. */
function withoutBotApiChoice(config: Config): Config {
  const visible = { ...config };
  delete visible.autopilotScheduleViaBot;
  return visible;
}
const key = telegramAiPostingKeys.settings;
type SettingsResponse = {
  mediaPreferenceIcons?: Record<string, ResolvedEmoji>;
  channel?: ChannelEndingSignatureSource & { id: string; photoUrl?: string | null };
  configuration: Config;
  mode: "TEST" | "REVIEW";
  draftExpirationDays: number;
  configured: boolean;
  configurationVersion: number;
  detectedLanguage: string;
};

export function AiPostingPage({
  viewNavigation,
  channelId,
  channelTitle: selectedChannelTitle,
  publishingCapabilities,
}: {
  viewNavigation?: ReactNode;
  channelId: string;
  channelTitle: string;
  publishingCapabilities?: {
    source: { sourceType?: "BOT" | "MTPROTO" } | null;
    captionLengthMax: number;
    messageLengthMax: number;
  } | null;
}) {
  const tx = useUiText();
  const client = useQueryClient();
  const [budgetVersion, setBudgetVersion] = useState<Record<string, number>>({});
  const [budgetEdited, setBudgetEdited] = useState<Record<string, boolean>>({});
  const [configs, setConfigs] = useState<Record<string, Config>>({});
  const { t } = useI18n();
  const [requestedTab, setSettingsTab] = useState<AiPostingSettingsTab>("autopilot");
  // The new design has no import/export section; an old link to it opens the first one.
  const v2 = useAppearance().appearance.design === "v2";
  const settingsTab = v2 && requestedTab === "transfer" ? "autopilot" : requestedTab;
  useEffect(() => {
    const syncTabFromUrl = () => {
      const requested = new URLSearchParams(window.location.search).get(
        "aiPostingTab",
      );
      if (
        ["idea", "writing", "images", "autopilot", "transfer"].includes(
          requested ?? "",
        )
      ) {
        setSettingsTab(requested as AiPostingSettingsTab);
      } else {
        setSettingsTab("autopilot");
      }
    };
    syncTabFromUrl();
    window.addEventListener("popstate", syncTabFromUrl);
    return () => window.removeEventListener("popstate", syncTabFromUrl);
  }, []);
  const changeSettingsTab = (tab: AiPostingSettingsTab) => {
    const url = new URL(window.location.href);
    url.searchParams.set("aiPostingTab", tab);
    window.history.pushState(window.history.state, "", url);
    setSettingsTab(tab);
  };
  const settingsTabHref = (tab: AiPostingSettingsTab) => {
    if (typeof window === "undefined") return `?aiPostingTab=${tab}`;
    const url = new URL(window.location.href);
    url.searchParams.set("aiPostingTab", tab);
    return `${url.pathname}${url.search}${url.hash}`;
  };
  const [endingEditorOpen, setEndingEditorOpen] = useState(false);
  const [endingDraft, setEndingDraft] = useState("");
  const [endingEmojiPacksOpen, setEndingEmojiPacksOpen] = useState(false);
  const settings = useQuery<SettingsResponse>({
    queryKey: key(channelId),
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
      ? `${effectiveEnding} | #${tx("hashtag")}`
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
    // The new design hides this choice, so an old draft of it must not count as an edit.
    ...(v2 ? { autopilotScheduleViaBot: settings.data?.configuration?.autopilotScheduleViaBot } : {}),
    mediaPreferences: normalizeAiPostingMediaPreferences(config),
  };
  const save = useMutation({
    onMutate: (configuration?: Config) => ({
      channelId,
      local: configs[channelId],
      configuration,
      expectedVersion: budgetEdited[channelId] ? budgetVersion[channelId] : settings.data?.configurationVersion,
    }),
    mutationFn: async (configuration: Config = effectiveConfig) =>
      (
        await api.put(`/telegram-channels/${channelId}/ai-posting`, {
          configuration: (() => {
            const value = v2 ? withoutBotApiChoice(configuration) : { ...configuration };
            if (!budgetEdited[channelId]) {
              delete value.aiDailyBudget;
              delete value.aiDailyBudgetEnabled;
            } else if (value.aiDailyBudget === "") value.aiDailyBudget = null;
            return value;
          })(),
          expectedConfigurationVersion: budgetEdited[channelId] ? budgetVersion[channelId] : settings.data?.configurationVersion,
        })
      ).data,
    onSuccess: async (result, _variables, snapshot) => {
      if (!snapshot) return;
      if (typeof result?.configurationVersion === "number") setBudgetVersion((current) =>
        current[snapshot.channelId] === snapshot.expectedVersion ? { ...current, [snapshot.channelId]: result.configurationVersion } : current);
      await client.invalidateQueries({ queryKey: telegramPostKeys.managedLists(snapshot.channelId) });
      await client.invalidateQueries({ queryKey: key(snapshot.channelId) }, { throwOnError: true });
      if (configs[snapshot.channelId] === snapshot.local)
        setBudgetEdited((edited) => ({ ...edited, [snapshot.channelId]: false }));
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
  const rememberImageRule = async (value: string) => {
    const mediaPreferences = appendAiPostingImageFeedback(
      effectiveConfig,
      value,
    );
    if (!mediaPreferences) return;
    await save.mutateAsync({
      ...effectiveConfig,
      mediaPreferences,
    });
  };
  const budgetInvalid = budgetEdited[channelId] && (
    (config.aiDailyBudgetEnabled === true && !config.aiDailyBudget) ||
    Boolean(config.aiDailyBudget && !/^\d{1,12}(?:\.\d{1,12})?$/.test(config.aiDailyBudget))
  );
  const settingsReady =
    Boolean(settings.data) &&
    !isAiPostingConfigDirty(effectiveConfig, settings.data?.configuration) &&
    !save.isPending;
  const previewsViaBot = settings.data?.configuration.autopilotScheduleViaBot === true ||
    publishingCapabilities?.source?.sourceType === "BOT";
  const previewLimits = previewsViaBot
    ? { captionLengthMax: BOT_PREVIEW_MESSAGE_LIMIT, messageLengthMax: BOT_PREVIEW_MESSAGE_LIMIT }
    : publishingCapabilities;
  const section = "space-y-4 bg-neutral-900/60";
  return (
    <div className="@container min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-3 @min-[54rem]:flex-nowrap @min-[54rem]:[&>[role=tablist]]:shrink-0">
        {viewNavigation}
        {settings.data && <AiPostingSettingsTabs
          value={settingsTab}
          onChange={changeSettingsTab}
          hrefForTab={settingsTabHref}
        />}
        {settings.data && !v2 && <AiPostingChannelAnalysis key={channelId} channelId={channelId}
          version={settings.data.configurationVersion} dirty={!settingsReady}
          onUse={(configuration) => {
            patch(configuration as Partial<Config>);
            changeSettingsTab("writing");
          }}
        />}
      </div>
      {settings.isLoading ? (
        <Card className={section + " text-sm text-neutral-400"}>
          {tx("Loading settings…")}
        </Card>
      ) : settings.isError ? (
        <ErrorState text={tx("Could not load the settings.")} onRetry={() => void settings.refetch()} />
      ) : (
        <>
          <AiPostingReviewQueue
            channelId={channelId}
            channelTitle={channelTitle}
            active={settings.data?.mode === "REVIEW"}
          />
          <div className="grid min-w-0 grid-cols-1 gap-4 @min-[58rem]:grid-cols-[minmax(0,390px)_minmax(0,1fr)]">
            <section aria-label={tx("Test posts")} className="min-w-0">
              <AiPostingTestConsole
                key={channelId}
                channelId={channelId}
                channelTitle={channelTitle}
                captionLengthMax={previewLimits?.captionLengthMax}
                messageLengthMax={previewLimits?.messageLengthMax}
                channelPhotoUrl={settings.data?.channel?.photoUrl ?? cachedChannelPhotoUrl}
                watermarkPreview={{
                  enabled: config.useChannelAvatarInMedia,
                  size: config.channelAvatarWatermarkSize ?? 12,
                  opacity: config.channelAvatarWatermarkOpacity ?? 100,
                  glass: config.channelAvatarWatermarkGlass !== false,
                  look: config.channelAvatarWatermarkLook ?? "auto",
                  x: config.channelAvatarWatermarkX ?? 100,
                  y: config.channelAvatarWatermarkY ?? 100,
                  onPositionChange: (x, y) => patch({
                    channelAvatarWatermarkX: x,
                    channelAvatarWatermarkY: y,
                  }),
                }}
                customEmojiPacks={endingEmoji.packs}
                preferenceIcons={aiPostingPreferenceIcons(
                  effectiveConfig.mediaPreferences,
                  settings.data?.mediaPreferenceIcons,
                )}
                dailyPostCount={3}
                settingsReady={settingsReady}
                onRememberImageRule={rememberImageRule}
              />
            </section>
            <section
              className="min-w-0 space-y-3"
              aria-label={tx("AI Posting settings")}
            >
              <div hidden={settingsTab !== "idea"}>
                <Card className={section}>
                  <h2 className="text-lg font-semibold">{tx("Channel idea")}</h2>
                  <p className="text-sm text-neutral-400">
                    {tx("Describe the audience and the value of the channel. The language sets the language of the posts.")}
                  </p>
                  <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-3">
                    <FormField label={tx("Who the channel is for")}>
                      <Textarea
                        value={config.audience}
                        onChange={(e) => patch({ audience: e.target.value })}
                        rows={3}
                        placeholder={tx("Who reads the posts and what matters to them")}
                      />
                    </FormField>
                    <FormField label={tx("What I want to give the audience")}>
                      <Textarea
                        value={config.topic}
                        onChange={(e) => patch({ topic: e.target.value })}
                        rows={3}
                        placeholder={tx("What benefit, knowledge or emotions readers should get")}
                      />
                    </FormField>
                  </div>
                  <FormField label={tx("Language")}>
                    <CustomSelect
                      value={config.language}
                      onChange={(language) => patch({ language })}
                      placeholder={tx("Detected from the channel")}
                      options={[
                        {
                          value: "",
                          label: `${tx("Detected")} · ${({ ru: "🇷🇺 Русский", en: "🇬🇧 English", uk: "🇺🇦 Українська", de: "🇩🇪 Deutsch", es: "🇪🇸 Español" } as Record<string, string>)[settings.data?.detectedLanguage ?? ""] || tx("choose the language yourself")}`,
                        },
                        { value: "ru", label: "Русский", iconEmoji: "🇷🇺" },
                        { value: "en", label: "English", iconEmoji: "🇬🇧" },
                        { value: "uk", label: "Українська", iconEmoji: "🇺🇦" },
                        { value: "de", label: "Deutsch", iconEmoji: "🇩🇪" },
                        { value: "es", label: "Español", iconEmoji: "🇪🇸" },
                      ]}
                    />
                  </FormField>
                  <AiPostingTaxonomyEditor
                    spheres={config.spheres ?? []}
                    rubrics={config.rubrics ?? []}
                    lengths={
                      config.lengths?.length
                        ? config.lengths
                        : DEFAULT_AI_POSTING_LENGTHS
                    }
                    mediaPreferences={effectiveConfig.mediaPreferences ?? []}
                    iconPresentations={
                      settings.data?.mediaPreferenceIcons ?? {}
                    }
                    onSpheres={(spheres) => patch({ spheres })}
                    onRubrics={(rubrics) => patch({ rubrics })}
                    onLengths={(lengths) => patch({ lengths })}
                  />
                  <AiPostingSphereWeights spheres={config.spheres ?? []} weights={config.sphereWeights ?? {}}
                    onChange={(sphereWeights) => patch({ sphereWeights })} />
                </Card>
              </div>
              <div hidden={settingsTab !== "writing"}>
                <Card className={section}>
                  <h2 className="text-lg font-semibold">{tx("How to write")}</h2>
                  <FormField label={tx("Writing style of the channel")}>
                    <Textarea value={config.style ?? ""} rows={4} maxLength={1200}
                      onChange={(event) => patch({ style: event.currentTarget.value })} />
                  </FormField>
                  <FormField label={tx("Use of the post history")}>
                    <CustomSelect
                      value={config.historyMode}
                      onChange={(historyMode) => patch({ historyMode })}
                      options={[
                        { value: "all", label: tx("All history") },
                        { value: "since", label: tx("From a chosen date") },
                        { value: "none", label: tx("Do not use") },
                      ]}
                    />
                  </FormField>
                  {config.historyMode === "since" && (
                    <FormField label={tx("Start date")}>
                      <DateInput
                        type="date"
                        value={config.historyFrom}
                        onChange={(e) => patch({ historyFrom: e.target.value })}
                      />
                    </FormField>
                  )}
                  <ToggleRow
                    checked={config.variedLength}
                    onChange={(variedLength) => patch({ variedLength })}
                    label={tx("Choose the post length automatically")}
                  />
                  <FormField label={tx("Emoji in posts")}>
                    <CustomSelect
                      value={config.emojiPolicy}
                      onChange={(emojiPolicy) =>
                        patch({
                          emojiPolicy: emojiPolicy as Config["emojiPolicy"],
                        })
                      }
                      options={[
                        {
                          value: "start",
                          label: tx("One fitting emoji at the start"),
                        },
                        {
                          value: "end",
                          label: tx("One emoji at the end of the text"),
                        },
                        {
                          value: "contextual",
                          label: tx("Fitting emoji at the start and in the text"),
                        },
                      ]}
                    />
                  </FormField>
                  <FormField label={tx("Fixed ending")}>
                    <div className="space-y-3 rounded-lg border border-neutral-800 bg-neutral-950/70 p-3">
                      <p className="text-xs text-neutral-400">
                        {tx("If your own ending is empty, posts get the default ending of the channel.")}
                      </p>
                      {effectiveEnding ? (
                        <TelegramPreviewChat
                          channelTitle={channelTitle}
                          channelPhotoUrl={
                            settings.data?.channel?.photoUrl ??
                            cachedChannelPhotoUrl
                          }
                          compact
                        >
                          <TelegramPreviewMessage>
                            <div className="px-3.5 py-3">
                              <RenderedPreviewText
                                text={endingPreview}
                                customEmojiPacks={endingEmoji.packs}
                              />
                            </div>
                          </TelegramPreviewMessage>
                        </TelegramPreviewChat>
                      ) : (
                        <div className="rounded-md border border-neutral-800 bg-neutral-900 px-3 py-3 text-sm text-neutral-400">
                          {tx("The channel has no link for the default ending.")}
                        </div>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          onClick={() => {
                            setEndingDraft(config.ending || baseEnding);
                            setEndingEditorOpen(true);
                          }}
                        >
                          <Pencil size={15} /> {" "}{tx("Set up the ending")}
                        </Button>
                        {config.ending ? (
                          <Button
                            type="button"
                            variant="secondary"
                            onClick={() => patch({ ending: "" })}
                          >
                            <RotateCcw size={15} /> {" "}{tx("Back to the default")}
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  </FormField>
                  <FormField label={tx("Hashtags")}>
                    <CustomSelect
                      ariaLabel={tx("Hashtags")}
                      value={config.hashtags}
                      onChange={(hashtags) => patch({ hashtags })}
                      options={[
                        { value: "disabled", label: tx("No hashtags") },
                        { value: "start", label: tx("At the start of the post") },
                        { value: "end", label: tx("At the end of the post") },
                        {
                          value: "ending_inline",
                          label: tx("One hashtag next to the ending"),
                        },
                      ]}
                    />
                  </FormField>
                </Card>
              </div>
              <div hidden={settingsTab !== "images"} className="space-y-3">
                <Card>
                  <FormField label={tx("Visual style of the channel")}>
                    <Textarea value={config.visualStyle ?? ""} rows={3} maxLength={850}
                      onChange={(event) => patch({ visualStyle: event.currentTarget.value })} />
                  </FormField>
                  <ToggleRow checked={config.visualVariety === true}
                    onChange={(visualVariety) => patch({ visualVariety })}
                    label={tx("Alternate image forms")}
                    description={tx("Still life, illustration, landscape, visual metaphor and documentary shot. In a batch these forms set the composition instead of the media preferences of the topic areas.")} />
                </Card>
                <AiPostingImagesSection
                  key={channelId}
                  channelId={channelId}
                  mode={config.imageMode}
                  hybridSearchPercent={effectiveConfig.hybridSearchPercent}
                  imageSearchSources={effectiveConfig.imageSearchSources}
                  onImageSearchSources={(imageSearchSources) => patch({ imageSearchSources })}
                  onHybridSearchPercent={(hybridSearchPercent) => patch({ hybridSearchPercent })}
                  preferences={effectiveConfig.mediaPreferences}
                  avoidances={config.imageAvoidances ?? []}
                  channelAvatarUrl={
                    settings.data?.channel?.photoUrl ?? cachedChannelPhotoUrl
                  }
                  useChannelAvatarInMedia={config.useChannelAvatarInMedia}
                  watermarkSize={config.channelAvatarWatermarkSize ?? 12}
                  watermarkOpacity={config.channelAvatarWatermarkOpacity ?? 100}
                  watermarkGlass={config.channelAvatarWatermarkGlass !== false}
                  watermarkLook={config.channelAvatarWatermarkLook ?? "auto"}
                  onWatermarkLook={(channelAvatarWatermarkLook) => patch({ channelAvatarWatermarkLook })}
                  watermarkX={config.channelAvatarWatermarkX ?? 100}
                  watermarkY={config.channelAvatarWatermarkY ?? 100}
                  onWatermarkPosition={(x, y) => patch({
                    channelAvatarWatermarkX: x,
                    channelAvatarWatermarkY: y,
                  })}
                  onMode={(imageMode) => patch({ imageMode })}
                  onPreferences={(mediaPreferences) =>
                    patch({ mediaPreferences })
                  }
                  onAvoidances={(imageAvoidances) => patch({ imageAvoidances })}
                  onUseChannelAvatarInMedia={(useChannelAvatarInMedia) =>
                    patch({ useChannelAvatarInMedia })
                  }
                  onWatermarkSize={(channelAvatarWatermarkSize) =>
                    patch({ channelAvatarWatermarkSize })
                  }
                  onWatermarkOpacity={(channelAvatarWatermarkOpacity) =>
                    patch({ channelAvatarWatermarkOpacity })
                  }
                  onWatermarkGlass={(channelAvatarWatermarkGlass) =>
                    patch({ channelAvatarWatermarkGlass })
                  }
                />
              </div>
              {settingsTab === "autopilot" ? (
                <>
                  {/* The new design hides the switch; the saved choice stays in force. */}
                  {v2 ? null : <ToggleRow
                    checked={config.autopilotScheduleViaBot === true}
                    onChange={(autopilotScheduleViaBot) => patch({ autopilotScheduleViaBot })}
                    label={t("telegram.posts.aiPostingAutopilot.viaBot")}
                    description={t("telegram.posts.aiPostingAutopilot.viaBotDescription")}
                  />}
                  <AiPostingDailyBudget enabled={config.aiDailyBudgetEnabled === true}
                    amount={config.aiDailyBudget ?? ""} invalid={Boolean(budgetInvalid)}
                    onChange={(value) => { if (!budgetEdited[channelId]) setBudgetVersion((current) => ({ ...current, [channelId]: settings.data?.configurationVersion ?? 1 })); setBudgetEdited((current) => ({ ...current, [channelId]: true })); patch(value); }} />
                  <AiPostingAutopilot key={channelId} channelId={channelId} />
                </>
              ) : null}
              <div hidden={settingsTab !== "transfer"}>
                <Card className={section}>
                  <AiPostingSettingsTransfer
                    channelId={channelId}
                    configuration={effectiveConfig}
                    onImported={async () => {
                      setBudgetEdited((current) => ({ ...current, [channelId]: false }));
                      setConfigs((current) => {
                        const next = { ...current };
                        delete next[channelId];
                        return next;
                      });
                      await client.invalidateQueries({ queryKey: key(channelId) });
                    }}
                  />
                </Card>
              </div>
              {settingsTab !== "transfer" ? (
                <div className="flex justify-end border-t border-neutral-800 pt-3">
                  <Button
                    disabled={
                      save.isPending || budgetInvalid ||
                      !isAiPostingConfigDirty(
                        effectiveConfig,
                        settings.data?.configuration,
                      )
                    }
                    onClick={() => save.mutate(effectiveConfig)}
                  >
                    <Save size={16} />
                    {save.isPending ? tx("Saving…") : tx("Save settings")}
                  </Button>
                </div>
              ) : null}
              {save.isError && (
                <p role="alert" className="text-sm text-rose-300">
                  {(save.error as { response?: { status?: number } })?.response?.status === 409
                    ? tx("The channel settings have changed. Copy your edits and reload the page.")
                    : tx("Could not save the settings.")}
                </p>
              )}
            </section>
          </div>
        </>
      )}
      <Modal
        open={endingEditorOpen}
        onClose={() => setEndingEditorOpen(false)}
        title={tx("Ending editor")}
        size="xl"
        footer={
          <div className="flex flex-wrap justify-between gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setEndingEmojiPacksOpen(true)}
            >
              {tx("Manage emoji packs")}
            </Button>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setEndingEditorOpen(false)}
              >
                {tx("Cancel")}
              </Button>
              <Button
                type="button"
                onClick={() => {
                  patch({
                    ending: storedChannelEnding(endingDraft, baseEnding),
                  });
                  setEndingEditorOpen(false);
                }}
              >
                {tx("Save ending")}
              </Button>
            </div>
          </div>
        }
      >
        <p className="mb-3 text-sm text-neutral-400">
          {tx("You can edit formatting, emoji and links right in the text. Clear the field and save to use the default ending of the channel again.")}
        </p>
        <div className="telegram-preview-wallpaper rounded-xl p-3 [&_[role=textbox]]:min-h-32">
          <TelegramPreviewMessage wide>
            <div className="px-3.5 py-3">
              <EditableTelegramPreviewText
                value={endingDraft}
                onChange={setEndingDraft}
                customEmojiPacks={endingEmoji.packs}
                ariaLabel={tx("Ending text")}
              />
            </div>
          </TelegramPreviewMessage>
        </div>
      </Modal>
      {endingEmojiPacksOpen && (
        <TelegramCustomEmojiPacksModal
          open
          onClose={() => setEndingEmojiPacksOpen(false)}
          packs={endingEmojiPacks.data?.packs ?? []}
          onImport={async (input) => {
            await telegramChannelsApi.importCustomEmojiPack(input);
            await endingEmojiPacks.refetch();
          }}
          onDetach={async (packId) => {
            await telegramChannelsApi.detachCustomEmojiPack(packId);
            await endingEmojiPacks.refetch();
          }}
          onRefresh={async (packId) => {
            await telegramChannelsApi.refreshCustomEmojiPack(packId);
            await endingEmojiPacks.refetch();
          }}
        />
      )}
    </div>
  );
}
