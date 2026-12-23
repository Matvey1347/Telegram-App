"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bot,
  Cable,
  ChartNoAxesCombined,
  Circle,
  CircleCheck,
  CircleDotDashed,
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
import { ChannelSystemBotAccessModal } from "./channel-system-bot-access-modal";
import { useModalAction } from "@/hooks/use-modal-action";
import { featureModalIcon } from "@/components/ui/feature-modal-icons";
import { ChannelSourcesSettings } from "./channel-sources-settings";
import {
  ChannelPublicationScheduleSettings,
  type ChannelPublicationScheduleDraft,
} from "./channel-publication-schedule-settings";

type SettingsTab = "appearance" | "economics" | "bot" | "sources" | "schedule";

const tabs = [
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "economics", label: "Economics", icon: ChartNoAxesCombined },
  { id: "schedule", label: "Schedule", icon: CalendarClock },
  { id: "bot", label: "Bot", icon: Bot },
  { id: "sources", label: "Sources", icon: Cable },
] as const;

function CompletionIcon({
  status,
}: {
  status: ChannelSettingsCompletionStatus;
}) {
  if (status === "complete")
    return (
      <CircleCheck size={15} className="text-emerald-400" aria-hidden="true" />
    );
  if (status === "partial")
    return (
      <CircleDotDashed
        size={15}
        className="text-amber-300"
        aria-hidden="true"
      />
    );
  return <Circle size={15} className="text-neutral-600" aria-hidden="true" />;
}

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
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [publisherDraft, setPublisherDraft] = useState<string[] | null>(null);
  const [draft, setDraft] = useState(() => createChannelSettingsDraft(channel));
  const channelDraftBaseline = createChannelSettingsDraft(channel);
  const [syncChanges, setSyncChanges] = useState<
    Partial<TelegramChannelSyncSelection>
  >({});
  const [autoSyncChange, setAutoSyncChange] = useState<boolean>();
  const [organicReportChange, setOrganicReportChange] = useState<boolean>();
  const [registerPending, setRegisterPending] = useState(false);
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
  const channelDetail = useQuery({
    queryKey: telegramChannelKeys.detail(channel.id),
    queryFn: () => telegramChannelsApi.get(channel.id),
    enabled:
      activeTab === "schedule" &&
      channel.organicBotPublicationNotificationsEnabled === undefined,
  });
  const organicReportEnabled =
    organicReportChange ??
    channel.organicBotPublicationNotificationsEnabled ??
    channelDetail.data?.organicBotPublicationNotificationsEnabled;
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
  const save = async () => {
    const result = await modalAction.run(
      async () => {
        const { autoSyncEnabled, ...settings } =
          buildChannelSettingsPayload(draft);
        const channelUpdate = telegramChannelsApi.updateQuiet(channel.id, {
          ...settings,
          ...syncChanges,
          ...(autoSyncChange === undefined ? {} : { autoSyncEnabled }),
          ...(organicReportChange === undefined
            ? {}
            : {
                organicBotPublicationNotificationsEnabled: organicReportChange,
              }),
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
      { successMessage: "Channel settings saved" },
    );
    if (result.status === "success") onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Channel settings"
      titleIcon={featureModalIcon("channel-settings")}
      size="xl"
      loading={modalAction.pending || registerPending || botCheckPending}
      footer={
        <div className="flex justify-end gap-2">
          {activeTab === "bot" && canManageBot ? (
            <div
              ref={setBotFooterEl}
              className="mr-auto flex flex-wrap gap-2"
            />
          ) : null}
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            loading={modalAction.pending}
            disabled={
              registerPending ||
              (activeTab === "schedule" &&
                publicationScheduleDraft !== null &&
                (!publicationScheduleDraft.scheduleId ||
                  publicationScheduleDraft.selectedSlotIds.length === 0)) ||
              channelSettingsDraftIsInvalid(draft)
            }
            onClick={() => void save()}
          >
            Save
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
              : "Telegram channel"}
          </p>
        </div>
        <div className="w-28 shrink-0" title="Overall channel setup">
          <div className="mb-1 flex items-center justify-between text-xs">
            <span className="text-neutral-500">Setup</span>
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
        aria-label="Channel settings sections"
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
              onClick={() => setActiveTab(tab.id)}
              aria-label={tab.label}
              className={`inline-flex shrink-0 items-center gap-2 rounded-md px-3 py-2 text-sm transition ${
                activeTab === tab.id
                  ? "bg-blue-600 text-white"
                  : "text-neutral-400 hover:bg-neutral-800 hover:text-white"
              }`}
            >
              <Icon size={16} aria-hidden="true" />
              {tab.label}
              <span
                className="ml-0.5"
                title={
                  status === "complete"
                    ? "Fully configured"
                    : status === "partial"
                      ? "Partially configured"
                      : "Not configured"
                }
              >
                <CompletionIcon status={status} />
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
          onRegisterPendingChange={setRegisterPending}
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
          onPublisherDraftChange={setPublisherDraft}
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
        <>
          <ChannelPublicationScheduleSettings
            channelId={channel.id}
            value={publicationScheduleDraft}
            onChange={setPublicationScheduleDraft}
          />
          <label className="mt-4 flex items-start gap-2 text-sm text-neutral-200">
            <input
              type="checkbox"
              checked={organicReportEnabled ?? false}
              disabled={organicReportEnabled === undefined}
              onChange={(event) => setOrganicReportChange(event.target.checked)}
            />
            <span>
              Organic publication reports
              <br />
              <span className="text-neutral-400">
                Send confirmed bot publications to the workspace notification
                group. Ads and mutual promotions use their existing
                notifications.
              </span>
            </span>
          </label>
          {channelDetail.isError && organicReportEnabled === undefined ? (
            <p className="text-sm text-rose-300">
              Could not load the report setting.
            </p>
          ) : null}
        </>
      ) : null}
    </Modal>
  );
}
