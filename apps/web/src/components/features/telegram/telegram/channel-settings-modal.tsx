"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bot,
  Cable,
  ChartNoAxesCombined,
  Palette,
  CalendarClock,
} from "lucide-react";
import type {
  CurrencySettings,
  TelegramChannel,
  TelegramChannelSyncSelection,
} from "@/lib/api";
import {
  telegramChannelsApi,
  telegramPublicationSchedulesApi,
} from "@/lib/api";
import {
  networkKeys,
  telegramChannelKeys,
  telegramPublicationScheduleKeys,
} from "@/lib/query-keys";
import { Button, FormField, Modal } from "@/components/ui/primitives";
import { TelegramEntityAvatar } from "./telegram-entity-avatar";
import { ChannelCompletionIcon } from "./channel-completion-icon";
import { useFinanceValuationCurrency } from "@/providers/finance-display-provider";
import { ChannelEconomicsEditor } from "./channel-economics-editor";
import { ChannelPresentationSettingsModal } from "./channel-presentation-settings-modal";
import {
  getChannelSettingsCompletion,
  getOverallChannelSettingsCompletion,
  type ChannelSettingsCompletionStatus,
} from "./channel-settings-completion";
import {
  buildChannelSettingsPayload,
  channelSettingsDraftIsInvalid,
  createChannelSettingsDraft,
  type ChannelSettingsDraft,
} from "./channel-settings-draft";
import {
  samePublicationSchedule,
  savedPublicationSchedule,
} from "./channel-settings-saved";
import { ChannelSystemBotAccessModal } from "./channel-system-bot-access-modal";
import { useModalAction } from "@/hooks/use-modal-action";
import { featureModalIcon } from "@/components/ui/feature-modal-icons";
import { ChannelSourcesSettings } from "./channel-sources-settings";
import { useWindowText } from "./use-window-text";
import {
  ChannelPublicationScheduleSettings,
  type ChannelPublicationScheduleDraft,
} from "./channel-publication-schedule-settings";

type SettingsTab = "appearance" | "economics" | "bot" | "sources" | "schedule";

const tabs = [
  { id: "appearance", label: "channelWindows.tabAppearance", icon: Palette },
  { id: "economics", label: "channelWindows.tabEconomics", icon: ChartNoAxesCombined },
  { id: "schedule", label: "channelWindows.tabSchedule", icon: CalendarClock },
  { id: "bot", label: "channelWindows.tabBot", icon: Bot },
  { id: "sources", label: "channelWindows.tabSources", icon: Cable },
] as const;

export function ChannelSettingsModal({
  channel,
  currencySettings,
  canManageBot = true,
  initialTab = "appearance",
  onClose,
}: {
  channel: TelegramChannel;
  currencySettings?: CurrencySettings | null;
  canManageBot?: boolean;
  initialTab?: SettingsTab;
  onClose: () => void;
}) {
  const { say, v2 } = useWindowText();
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  /** `saved` is remembered with the first change: the loaded sources may be forgotten before the window closes. */
  const [publisherChange, setPublisherChange] = useState<{ order: string[]; saved: string[] } | null>(null);
  const publisherDraft = publisherChange?.order ?? null;
  const displayCurrency = useFinanceValuationCurrency();
  const [draft, setDraft] = useState(() => createChannelSettingsDraft(channel, displayCurrency));
  const [openedDraft, setOpenedDraft] = useState(draft);
  const [leaving, setLeaving] = useState(false);
  const channelDraftBaseline = createChannelSettingsDraft(channel, displayCurrency);
  const [syncChanges, setSyncChanges] = useState<
    Partial<TelegramChannelSyncSelection>
  >({});
  const [autoSyncChange, setAutoSyncChange] = useState<boolean>();
  const [registerPending, setRegisterPending] = useState(false);
  const [iconPending, setIconPending] = useState(false);
  const [botCheckPending, setBotCheckPending] = useState(false);
  const [botFooterEl, setBotFooterEl] = useState<HTMLDivElement | null>(null);
  const [publicationScheduleDraft, setPublicationScheduleDraft] =
    useState<ChannelPublicationScheduleDraft | null>(null);
  const queryClient = useQueryClient();
  const modalAction = useModalAction();
  const scheduleAssignment = useQuery({
    queryKey: telegramPublicationScheduleKeys.assignment(channel.id),
    queryFn: () => telegramPublicationSchedulesApi.getAssignment(channel.id),
  });
  const visibleTabs = tabs.filter((tab) => tab.id !== "bot" || canManageBot);
  const completion = getChannelSettingsCompletion(channel, draft);
  const completionFor = (
    tab: (typeof tabs)[number],
  ): ChannelSettingsCompletionStatus =>
    tab.id === "schedule"
      ? scheduleAssignment.data
        ? "complete"
        : scheduleAssignment.isLoading
          ? "partial"
          : "empty"
      : completion[tab.id];
  const completionPercent = getOverallChannelSettingsCompletion(channel, {
    draft,
    includeBot: canManageBot,
    scheduleStatus: completionFor(tabs[2]),
  }).percent;
  const updateDraft = (patch: Partial<ChannelSettingsDraft>) =>
    setDraft((current) => ({ ...current, ...patch }));
  const settingsOf = (value: ChannelSettingsDraft) =>
    JSON.stringify({ ...buildChannelSettingsPayload(value), autoSyncEnabled: null });
  const unsaved =
    settingsOf(draft) !== settingsOf(openedDraft) ||
    Object.keys(syncChanges).length > 0 ||
    autoSyncChange !== undefined ||
    (publisherChange !== null &&
      publisherChange.order.join() !== publisherChange.saved.join()) ||
    (publicationScheduleDraft !== null &&
      !samePublicationSchedule(publicationScheduleDraft, savedPublicationSchedule(scheduleAssignment.data)));
  /** Escape, the backdrop and the cross; «Cancel» drops the changes on purpose. */
  const leave = () => {
    // Escape reaches this window too while the question is open: it only closes the question.
    if (leaving) return;
    if (v2 && unsaved) setLeaving(true);
    else onClose();
  };
  const save = async () => {
    const result = await modalAction.run(
      async () => {
        const { autoSyncEnabled, ...settings } =
          buildChannelSettingsPayload(draft);
        const channelUpdate = telegramChannelsApi.updateQuiet(channel.id, {
          ...settings,
          ...syncChanges,
          ...(autoSyncChange === undefined ? {} : { autoSyncEnabled }),
        });
        const scheduleUpdate = publicationScheduleDraft?.scheduleId
          ? telegramPublicationSchedulesApi.assignQuiet(channel.id, {
              scheduleId: publicationScheduleDraft.scheduleId,
              selectionMode: "SUBSET",
              selectedSlotIds: publicationScheduleDraft.selectedSlotIds,
            })
          : Promise.resolve(null);
        const settled = await Promise.allSettled([
          channelUpdate,
          scheduleUpdate,
          publisherDraft === null
            ? Promise.resolve(null)
            : telegramChannelsApi.setPublishers(channel.id, publisherDraft),
        ]);
        // The publishers are saved even if the rest is not.
        if (publisherDraft !== null && settled[2].status === "fulfilled")
          setPublisherChange({ order: publisherDraft, saved: publisherDraft });
        const failed = settled.find(
          (item): item is PromiseRejectedResult => item.status === "rejected",
        );
        if (failed) throw failed.reason;
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: telegramChannelKeys.lists(),
          }),
          queryClient.invalidateQueries({
            queryKey: telegramChannelKeys.cardLists(),
          }),
          queryClient.invalidateQueries({ queryKey: networkKeys.list() }),
          queryClient.invalidateQueries({
            queryKey: telegramChannelKeys.detail(channel.id),
          }),
          ...(publisherDraft === null
            ? []
            : [
                queryClient.invalidateQueries({
                  queryKey: telegramChannelKeys.analyticsSources(channel.id),
                }),
              ]),
          queryClient.invalidateQueries({
            queryKey: telegramChannelKeys.trafficAttribution(channel.id),
          }),
          queryClient.invalidateQueries({
            queryKey: telegramPublicationScheduleKeys.assignment(channel.id),
          }),
          ...(publicationScheduleDraft
            ? [
                queryClient.invalidateQueries({
                  queryKey: telegramPublicationScheduleKeys.all(),
                }),
              ]
            : []),
        ]);
      },
      { successMessage: say("channelWindows.settingsSaved") },
    );
    if (result.status === "success") onClose();
  };

  return (
    <>
    <Modal
      open
      onClose={leave}
      title={say("channelWindows.settings")}
      titleIcon={featureModalIcon("channel-settings")}
      size="xl"
      stableHeight={v2}
      loading={modalAction.pending || registerPending || botCheckPending}
      footer={
        <div className={`flex justify-end gap-2 ${v2 ? "flex-wrap" : ""}`}>
          {activeTab === "bot" && canManageBot ? (
            <div
              ref={setBotFooterEl}
              className={`mr-auto flex flex-wrap gap-2 ${v2 ? "max-sm:w-full" : ""}`}
            />
          ) : null}
          <Button type="button" variant="secondary" onClick={onClose}>
            {say("channelWindows.cancel")}
          </Button>
          <Button
            type="button"
            loading={modalAction.pending}
            disabled={
              registerPending ||
              iconPending ||
              (activeTab === "schedule" &&
                publicationScheduleDraft !== null &&
                (!publicationScheduleDraft.scheduleId ||
                  publicationScheduleDraft.selectedSlotIds.length === 0)) ||
              channelSettingsDraftIsInvalid(draft)
            }
            onClick={() => void save()}
          >
            {say("channelWindows.save")}
          </Button>
        </div>
      }
    >
      <div className="mb-4 flex items-center gap-3 rounded-xl border border-neutral-800 bg-neutral-950/50 p-3">
        <TelegramEntityAvatar
          imageUrl={channel.photoUrl}
          kind="channel"
          size="md"
          alt={channel.title}
        />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-white">{channel.title}</p>
          <p className="truncate text-sm text-neutral-400">
            {channel.username
              ? `@${channel.username.replace(/^@/, "")}`
              : say("channelWindows.telegramChannel")}
          </p>
        </div>
        <div className="w-28 shrink-0" title={say("channelWindows.overallSetup")}>
          <div className="mb-1 flex items-center justify-between text-xs">
            <span className="text-neutral-500">{say("channelWindows.setup")}</span>
            <span className="font-medium text-neutral-300">
              {completionPercent}%
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-neutral-800">
            <div
              className="h-full rounded-full bg-blue-500 transition-[width]"
              style={{ width: `${completionPercent}%` }}
            />
          </div>
        </div>
      </div>
      <div
        className="mb-5 flex gap-1 overflow-x-auto rounded-lg border border-neutral-800 bg-neutral-950/40 p-1"
        role="tablist"
        aria-label={say("channelWindows.settingsSections")}
      >
        {visibleTabs.map((tab) => {
          const Icon = tab.icon;
          const status = completionFor(tab);
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              disabled={iconPending}
              onClick={() => setActiveTab(tab.id)}
              aria-label={say(tab.label)}
              className={`inline-flex shrink-0 items-center gap-2 rounded-md px-3 py-2 text-sm transition ${
                activeTab === tab.id
                  ? "bg-blue-600 text-white"
                  : "text-neutral-400 hover:bg-neutral-800 hover:text-white"
              }`}
            >
              <Icon size={16} aria-hidden="true" />
              {say(tab.label)}
              <span
                className="ml-0.5"
                title={
                  status === "complete"
                    ? say("channelWindows.fullyConfigured")
                    : status === "partial"
                      ? say("channelWindows.partiallyConfigured")
                      : say("channelWindows.notConfigured")
                }
              >
                <ChannelCompletionIcon status={status} inherit={v2 && activeTab === tab.id} />
              </span>
            </button>
          );
        })}
      </div>
      {activeTab === "appearance" ? (
        <ChannelPresentationSettingsModal
          channel={channel}
          onClose={onClose}
          draft={draft}
          onDraftChange={updateDraft}
          onDraftLoaded={(patch) => {
            setOpenedDraft((current) => ({ ...current, ...patch }));
            updateDraft(patch);
          }}
          onRegisterPendingChange={setRegisterPending}
          onIconPendingChange={setIconPending}
          embedded
        />
      ) : null}
      {activeTab === "economics" ? (
        <ChannelEconomicsEditor
          channel={channel}
          currencySettings={currencySettings}
          onClose={onClose}
          draft={draft}
          onDraftChange={updateDraft}
          embedded
        />
      ) : null}
      {activeTab === "bot" && canManageBot ? (
        <ChannelSystemBotAccessModal
          channel={channel}
          onClose={onClose}
          onPendingChange={setBotCheckPending}
          footerContainer={botFooterEl}
          embedded
        />
      ) : null}
      {activeTab === "sources" ? (
        <ChannelSourcesSettings
          channel={channel}
          publisherDraft={publisherDraft}
          onPublisherDraftChange={(order, saved) =>
            setPublisherChange(
              (current) => order && { order, saved: current?.saved ?? saved },
            )
          }
          autoSyncEnabled={autoSyncChange}
          syncChanges={syncChanges}
          onSyncChange={(key, value, baseline) =>
            setSyncChanges((current) => {
              const next = { ...current };
              if (value === baseline) delete next[key];
              else next[key] = value;
              return next;
            })
          }
          postSyncLimit={draft.postSyncLimit}
          hasUnsavedChanges={
            Object.keys(syncChanges).length > 0 ||
            autoSyncChange !== undefined ||
            draft.postSyncLimit !== channelDraftBaseline.postSyncLimit
          }
          onAutoSyncChange={(autoSyncEnabled, baseline) => {
            setAutoSyncChange(
              autoSyncEnabled === baseline ? undefined : autoSyncEnabled,
            );
            updateDraft({ autoSyncEnabled });
          }}
          onPostSyncLimitChange={(postSyncLimit) =>
            updateDraft({ postSyncLimit })
          }
        />
      ) : null}
      {activeTab === "schedule" ? (
        <ChannelPublicationScheduleSettings
          channelId={channel.id}
          value={publicationScheduleDraft}
          onChange={setPublicationScheduleDraft}
        />
      ) : null}
    </Modal>
    <Modal open={leaving} size="xs" onClose={() => setLeaving(false)} title={say("channelWindows.leaveTitle")}>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="secondary" onClick={() => setLeaving(false)}>{say("channelWindows.leaveStay")}</Button>
        <Button type="button" variant="danger" onClick={onClose}>{say("channelWindows.leaveClose")}</Button>
      </div>
    </Modal>
    </>
  );
}
