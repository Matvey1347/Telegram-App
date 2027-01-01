"use client";

import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { useMemo, useState } from "react";
import { useAuth } from "@/hooks/use-auth";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { useFinanceValuationCurrency } from "@/providers/finance-display-provider";
import { sortChannelsByScale } from "@/components/features/telegram/telegram/channel-economics-summary";
import { TelegramChannelCatalogCard } from "@/components/features/telegram/telegram/telegram-channel-catalog-card";
import {
  ChannelSyncScopeModal,
  DEFAULT_CHANNEL_SYNC_SELECTION,
  WorkspaceChannelSyncModal,
  syncSelectionFromChannel,
} from "@/components/features/telegram/telegram/channel-sync-scope-modal";
import { TelegramChannelsHeaderActions } from "@/components/features/telegram/telegram/telegram-channels-header-actions";
import type { TelegramChannelExportSelection } from "@/components/features/telegram/telegram/telegram-channel-export-modal";
import {
  telegramChannelsApi,
  type TelegramChannel,
  type TelegramChannelAdAnalysis,
  type TelegramChannelNetwork,
  type TelegramChannelSyncSelection,
} from "@/lib/api";
import {
  ErrorState,
  ConfirmDeleteModal,
  EmptyState,
  LoadingState,
  PageHeader,
} from "@/components/ui/primitives";
import { useAppToast } from "@/providers/toast-provider";
import {
  parseTelegramChannelLifecycle as parseChannelLifecycleTab,
  TELEGRAM_CHANNEL_LIFECYCLE_TABS,
  TELEGRAM_CHANNEL_TAB_LABELS,
  TELEGRAM_CHANNEL_TAB_OPTIONS,
  type TelegramChannelLifecycleFilter as ChannelLifecycleTab,
  type TelegramChannelsTab as TelegramTab,
} from "@/components/features/telegram/telegram/telegram-channels-route-state";
import { usePersistedRouteTab } from "@/hooks/use-persisted-route-tab";
import {
  downloadTelegramChannelExport,
  safeTelegramChannelExportName,
} from "@/components/features/telegram/telegram/telegram-channel-export";

import { AdAnalysisModal } from "./telegram-channels-analysis-modal";
import {
  TelegramNetworksSection,
  NetworkFormModal,
} from "./telegram-channels-networks-panel";
import { ImportChannelModal } from "./telegram-channels-import-modal";
import {
  requestErrorMessage,
  isOwnChannel,
} from "./telegram-channels-workspace-utils";
import { adAnalysisPermissions, telegramChannelsPermissions } from "./telegram-channels-permissions";
import { useTelegramChannelsWorkspaceReads } from "./use-telegram-channels-workspace-reads";
import { useTelegramChannelsWorkspaceMutations } from "./use-telegram-channels-workspace-mutations";
import { type ChannelSort, DEFAULT_DIRECTION, type SortDirection } from "./v2/channel-figures";
import { ChannelListV2 } from "./v2/channel-list-v2";
import { NetworkListV2 } from "./v2/network-list-v2";
import { IntakeTableEntryV2 } from "./v2/intake-table-v2";
import { ChannelsHeadV2 } from "./v2/channels-head-v2";
import v2Styles from "./v2/channels-v2.module.css";
import { useUiText } from "@/i18n/ui-text";

const MtprotoAccountsPanel = dynamic(
  () =>
    import("@/components/features/telegram/telegram/telegram-account-panels").then(
      (module) => module.MtprotoAccountsPanel,
    ),
  { loading: () => null },
);
const TelegramChannelExportModal = dynamic(
  () =>
    import("@/components/features/telegram/telegram/telegram-channel-export-modal").then(
      (module) => module.TelegramChannelExportModal,
    ),
  { loading: () => null },
);
const TELEGRAM_TAB_STORAGE_KEY = "telegram-channels:last-tab";
export function TelegramChannelsWorkspace() {
  return <AppShell><TelegramChannelsContent /></AppShell>;
}

function TelegramChannelsContent() {
  const tx = useUiText();
  const v2 = useIsV2();
  const [sort, setSort] = useState<ChannelSort>("subscribers");
  // Each field remembers its own direction for as long as the field itself is remembered.
  const [directions, setDirections] = useState<Partial<Record<ChannelSort, SortDirection>>>({});
  const direction = directions[sort] ?? DEFAULT_DIRECTION[sort];
  const { user, workspace } = useAuth();
  const access = workspace?.access;
  const canConnectAccount = !!access?.isOwner || !!access?.permissionKeys.some((key) => key === "mtproto.manageOwn" || key === "mtproto.manageAny");
  const can = telegramChannelsPermissions(access);
  const displayCurrency = useFinanceValuationCurrency();
  const searchParams = useSearchParams();
  const { pushToast } = useAppToast();
  const [importOpen, setImportOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [mtprotoCreateOpen, setMtprotoCreateOpen] = useState(false);
  const [tab, setPersistedTab] = usePersistedRouteTab({
    param: "tab",
    storageKey: TELEGRAM_TAB_STORAGE_KEY,
    allowedValues: TELEGRAM_CHANNEL_TAB_OPTIONS.all,
    defaultValue: "channels",
    impliedValue: v2 && searchParams.has("lifecycle") ? "channels" : null,
  });
  // The new design has no archive: an old link to it shows the active channels.
  const lifecycleTab = v2 ? "active" : parseChannelLifecycleTab(searchParams.get("lifecycle"));
  const [deleting, setDeleting] = useState<TelegramChannel | null>(null);

  const [networkFormOpen, setNetworkFormOpen] = useState(false);
  const [openNetworkId, setOpenNetworkId] = useState<string>();
  const [editingNetwork, setEditingNetwork] =
    useState<TelegramChannelNetwork | null>(null);
  const [deletingNetwork, setDeletingNetwork] =
    useState<TelegramChannelNetwork | null>(null);
  const [analysisEditor, setAnalysisEditor] = useState<{
    channel: TelegramChannel;
    analysis?: TelegramChannelAdAnalysis;
  } | null>(null);
  const [syncTargetChannel, setSyncTargetChannel] =
    useState<TelegramChannel | null>(null);
  const [syncSelection, setSyncSelection] =
    useState<TelegramChannelSyncSelection>(DEFAULT_CHANNEL_SYNC_SELECTION);
  const [syncPostLimit, setSyncPostLimit] = useState(50);
  const [workspaceSyncOpen, setWorkspaceSyncOpen] = useState(false);
  const [deletingAnalysis, setDeletingAnalysis] = useState<{
    channel: TelegramChannel;
    analysis: TelegramChannelAdAnalysis;
  } | null>(null);
  const updateTabs = (next: {
    tab?: TelegramTab;
    lifecycle?: ChannelLifecycleTab;
  }) => {
    const nextTab = next.tab || tab;
    setPersistedTab(nextTab, (params) => {
      if (next.lifecycle) params.set("lifecycle", next.lifecycle);
    });
  };

  const {
    channels,
    channelCounts,
    channelsLoading,
    channelsError,
    networks,
    networksLoading,
    networksError,
    networkCandidates,
    currencySettings,
    rates,
  } = useTelegramChannelsWorkspaceReads({
    tab,
    lifecycleTab,
    networkFormOpen,
    editingNetwork,
    networkOpen: v2 && Boolean(openNetworkId),
    messageTemplatesOpen: false,
    exportOpen,
  });
  const {
    importMutation,
    saveAnalysisMutation,
    deleteAnalysisMutation,
    deleteMutation,
    isDeleting,
    archiveMutation,
    restoreMutation,
    createNetworkMutation,
    updateNetworkMutation,
    deleteNetworkMutation,
    syncNowMutation,
  } = useTelegramChannelsWorkspaceMutations({
    setImportOpen,
    setAnalysisEditor,
    setDeletingAnalysis,
    setDeleting,
    setNetworkFormOpen,
    setEditingNetwork,
    setDeletingNetwork,
    setSyncTargetChannel,
    updateTabs,
  });
  const filteredChannels = useMemo(
    () => sortChannelsByScale(channels || []),
    [channels],
  );
  const ownChannels = useMemo(
    () => (channels || []).filter(isOwnChannel),
    [channels],
  );
  const hasLoadedChannels = Boolean(channels?.[0]);
  const channelsInitialLoading = channelsLoading && !hasLoadedChannels;
  const channelsInitialError = Boolean(channelsError) && !hasLoadedChannels;
  const emptyText = tx("No channels");
  const handleExport = async (selection: TelegramChannelExportSelection) => {
    const { channelIds, sections } = selection;
    const selectedChannels = (channels || []).filter((channel) =>
      channelIds.includes(channel.id),
    );
    if (!selectedChannels.length) {
      pushToast(tx("Select at least one channel."), "error");
      return;
    }
    setExporting(true);
    try {
      for (const channel of selectedChannels) {
        const blob = await telegramChannelsApi.export(channel.id, sections, displayCurrency);
        const baseName = safeTelegramChannelExportName(
          channel.username || channel.title,
        );
        downloadTelegramChannelExport(
          blob,
          `${baseName}_export_${new Date().toISOString().slice(0, 10)}.xlsx`,
        );
      }
      setExportOpen(false);
      pushToast(
        selectedChannels.length === 1
          ? tx("Export downloaded.")
          : tx("Downloaded {count} export files.", { count: selectedChannels.length }),
        "success",
      );
    } catch (requestError) {
      pushToast(requestErrorMessage(requestError, tx("Export failed.")), "error");
    } finally {
      setExporting(false);
    }
  };
  const openCreateNetwork = () => {
    setEditingNetwork(null);
    setNetworkFormOpen(true);
  };
  const allowedNetworks = networks.map((network) => ({
    ...network,
    canEdit: network.canEdit && can.canEdit,
    canDelete: network.canDelete && can.canDelete,
  }));
  const cardActions = {
    currencySettings,
    onRestore: can.canEdit && !v2 ? (channelId: string) => restoreMutation.mutate(channelId) : undefined,
    onArchive: can.canEdit && !v2 ? (channelId: string) => archiveMutation.mutate(channelId) : undefined,
    onDelete: can.canDelete ? setDeleting : undefined,
    onSync: can.canEdit ? (target: TelegramChannel) => {
      setSyncTargetChannel(target);
      setSyncSelection(syncSelectionFromChannel(target));
      setSyncPostLimit(target.postSyncLimit ?? 50);
    } : undefined,
    onRefreshPublicData: can.canCreate
      ? (username: string) => importMutation.mutate({ input: `@${username}`, mode: "refresh" })
      : undefined,
    analysisCan: adAnalysisPermissions(access, user?.id),
    onEditAnalysis: (target: TelegramChannel, analysis?: TelegramChannelAdAnalysis) =>
      setAnalysisEditor({ channel: target, analysis }),
    onDeleteAnalysis: (target: TelegramChannel, analysis: TelegramChannelAdAnalysis) =>
      setDeletingAnalysis({ channel: target, analysis }),
  };
  const v2Actions = {
    ...cardActions,
    canEdit: can.canEdit,
    // A channel that is being deleted right now is not deleted twice.
    onDelete: can.canDelete
      ? (target: TelegramChannel) => {
          if (!isDeleting(target.id)) setDeleting(target);
        }
      : undefined,
  };
  const addV2 = {
    channels: can.canCreate ? () => setImportOpen(true) : undefined,
    networks: can.canCreate ? openCreateNetwork : undefined,
    accounts: canConnectAccount ? () => setMtprotoCreateOpen(true) : undefined,
  }[tab];
  const body = (
    <>
      {v2 ? (
        <ChannelsHeadV2
          tab={tab}
          onTab={(next) => updateTabs({ tab: next })}
          sort={sort}
          direction={direction}
          onSort={(field, next) => {
            setSort(field);
            if (next) setDirections((known) => ({ ...known, [field]: next }));
          }}
          onAdd={addV2}
        />
      ) : <>
      <PageHeader
        title={tx("Telegram")}
        subtitle={tx("Channels, networks and Telegram accounts")}
        action={
          <TelegramChannelsHeaderActions
            tab={tab}
            hasChannels={Boolean(channels?.length)}
            canConnectAccount={canConnectAccount}
            canCreateChannels={can.canCreate}
            onCreateNetwork={openCreateNetwork}
            onConnectAccount={() => setMtprotoCreateOpen(true)}
            onSyncAll={can.canEdit ? () => setWorkspaceSyncOpen(true) : undefined}
            onExport={() => setExportOpen(true)}
            onImport={() => setImportOpen(true)}
          />
        }
      />
      <div className="mb-5 inline-flex rounded-lg border border-neutral-700 bg-neutral-900 p-1">
        {TELEGRAM_CHANNEL_TAB_OPTIONS.primary.map((item) => (
          <button
            key={item}
            type="button"
            className={`rounded-md px-4 py-2 text-sm ${tab === item ? "bg-blue-600 text-white" : "text-neutral-300 hover:bg-neutral-800"}`}
            onClick={() => updateTabs({ tab: item })}
          >
            {TELEGRAM_CHANNEL_TAB_LABELS[item]}
          </button>
        ))}
      </div>
      </>}
      {tab === "channels" && v2 && can.canSeeIntake ? <IntakeTableEntryV2 /> : null}
      {tab === "channels" && v2 ? (
        <ChannelListV2
          channels={filteredChannels}
          loading={channelsInitialLoading}
          failed={channelsInitialError}
          sort={sort}
          direction={direction}
          {...v2Actions}
        />
      ) : tab === "channels" ? (
        <>
          <div className="mb-3 flex gap-1 border-b border-neutral-800" aria-label={tx("Channel status")}>
            {TELEGRAM_CHANNEL_LIFECYCLE_TABS.map(({ status, label, countKey }) => {
              const count = channelCounts?.[countKey];
              return (
              <button
                key={status}
                type="button"
                aria-pressed={lifecycleTab === status}
                className={`border-b-2 px-3 py-2 text-sm ${lifecycleTab === status ? "border-blue-500 text-white" : "border-transparent text-neutral-400 hover:text-white"}`}
                onClick={() => updateTabs({ lifecycle: status })}
              >
                {label} ({count ?? 0})
              </button>
              );
            })}
          </div>
          {channelsInitialLoading ? <LoadingState /> : null}
          {channelsInitialError ? (
            <ErrorState text={tx("Failed to load channels")} />
          ) : null}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {filteredChannels.map((channel: TelegramChannel) => (
              <TelegramChannelCatalogCard key={channel.id} channel={channel} {...cardActions} />
            ))}
          </div>
          {!channelsInitialLoading &&
          !channelsInitialError &&
          !filteredChannels.length ? (
            <EmptyState text={emptyText} />
          ) : null}
        </>
      ) : tab === "networks" && v2 ? (
        <NetworkListV2
          networks={allowedNetworks}
          loading={networksLoading}
          failed={Boolean(networksError)}
          openId={openNetworkId}
          onOpen={setOpenNetworkId}
          channels={channels}
          candidates={networkCandidates}
          channelActions={v2Actions}
          onEdit={(network) => {
            setEditingNetwork(network);
            setNetworkFormOpen(true);
          }}
          onDelete={setDeletingNetwork}
          onSave={(network, payload) => updateNetworkMutation.mutate({ network, payload })}
          saving={updateNetworkMutation.isPending}
          pendingDefault={updateNetworkMutation.isPending ? (updateNetworkMutation.variables?.payload.isDefaultForVp !== undefined ? "isDefaultForVp" : updateNetworkMutation.variables?.payload.isDefaultForLeads !== undefined ? "isDefaultForLeads" : undefined) : undefined}
        />
      ) : tab === "networks" ? (
        <TelegramNetworksSection
          networks={allowedNetworks}
          loading={networksLoading}
          error={networksError}
          moneySettings={currencySettings}
          rates={rates}
          onEdit={(network) => {
            setEditingNetwork(network);
            setNetworkFormOpen(true);
          }}
          onDelete={setDeletingNetwork}
        />
      ) : tab === "accounts" ? (
        <MtprotoAccountsPanel
          createOpen={mtprotoCreateOpen}
          onCreateClose={() => setMtprotoCreateOpen(false)}
        />
      ) : null}
      <ImportChannelModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onSubmit={(input) => importMutation.mutate({ input, mode: "import" })}
        isSubmitting={importMutation.isPending}
      />
      {exportOpen ? (
        <TelegramChannelExportModal
          open={exportOpen}
          channels={channels || []}
          networks={networks}
          defaultChannelIds={filteredChannels.map((channel) => channel.id)}
          isSubmitting={exporting}
          onClose={() => setExportOpen(false)}
          onSubmit={handleExport}
        />
      ) : null}
      <ChannelSyncScopeModal
        open={!!syncTargetChannel}
        title={
          syncTargetChannel ? tx("Sync {title}", { title: syncTargetChannel.title }) : tx("Sync channel")
        }
        description={tx("Choose what to sync for this channel.")}
        helperText={tx("This selection applies only to this sync. Saved channel settings remain unchanged.")}
        selection={syncSelection}
        postLimit={syncPostLimit}
        isSyncing={syncNowMutation.isPending}
        submitLabel={tx("Sync selected")}
        onClose={() => setSyncTargetChannel(null)}
        onSelectionChange={setSyncSelection}
        onPostLimitChange={setSyncPostLimit}
        onSyncAll={() =>
          syncTargetChannel
            ? syncNowMutation.mutate({
                channelId: syncTargetChannel.id,
                payload: {
                  ...DEFAULT_CHANNEL_SYNC_SELECTION,
                  postLimit: syncPostLimit,
                },
              })
            : undefined
        }
        onSubmit={(payload) =>
          syncTargetChannel
            ? syncNowMutation.mutate({
                channelId: syncTargetChannel.id,
                payload,
              })
            : undefined
        }
      />
      <WorkspaceChannelSyncModal
        open={workspaceSyncOpen}
        onClose={() => setWorkspaceSyncOpen(false)}
      />
      <ConfirmDeleteModal
        open={!!deleting}
        entityName={deleting?.title ?? ""}
        description={tx("This deletes the channel and related campaigns, promos, invite links, and stats.")}
        onClose={() => setDeleting(null)}
        onConfirm={() =>
          deleting ? deleteMutation.mutateAsync(deleting.id) : undefined
        }
        label={tx("Delete")}
      />
      <NetworkFormModal
        v2={v2}
        open={networkFormOpen}
        network={networks.find((network) => network.id === editingNetwork?.id) ?? editingNetwork}
        channels={ownChannels}
        pendingDefault={updateNetworkMutation.isPending ? (updateNetworkMutation.variables?.payload.isDefaultForVp !== undefined ? "isDefaultForVp" : updateNetworkMutation.variables?.payload.isDefaultForLeads !== undefined ? "isDefaultForLeads" : undefined) : undefined}
        onDefaultChange={(field, value) => {
          const network = networks.find((item) => item.id === editingNetwork?.id);
          if (network) updateNetworkMutation.mutate({ network, payload: { [field]: value } });
        }}
        isSubmitting={
          createNetworkMutation.isPending || updateNetworkMutation.isPending
        }
        onClose={() => {
          setNetworkFormOpen(false);
          setEditingNetwork(null);
        }}
        onSubmit={(payload) => {
          if (editingNetwork) {
            updateNetworkMutation.mutate({ network: editingNetwork, payload });
          } else {
            createNetworkMutation.mutate({
              name: payload.name!,
              description: payload.description,
              iconId: payload.iconId,
              telegramChannelIds: payload.telegramChannelIds!,
            });
          }
        }}
      />
      <ConfirmDeleteModal
        open={!!deletingNetwork}
        entityName={deletingNetwork?.name ?? ""}
        description={tx("This deletes only the network. Telegram channels remain untouched.")}
        onClose={() => setDeletingNetwork(null)}
        onConfirm={() =>
          deletingNetwork
            ? deleteNetworkMutation.mutateAsync(deletingNetwork.id)
            : undefined
        }
        label={tx("Delete")}
      />
      <AdAnalysisModal
        open={!!analysisEditor}
        channel={analysisEditor?.channel}
        analysis={analysisEditor?.analysis}
        currencies={currencySettings?.supportedCurrencies ?? []}
        isSubmitting={saveAnalysisMutation.isPending}
        onClose={() => setAnalysisEditor(null)}
        onSubmit={(payload) => {
          if (!analysisEditor) return;
          saveAnalysisMutation.mutate({
            channelId: analysisEditor.channel.id,
            analysisId: analysisEditor.analysis?.id,
            payload,
          });
        }}
      />
      <ConfirmDeleteModal
        open={!!deletingAnalysis}
        entityName={deletingAnalysis?.channel.title ?? ""}
        description={tx("This deletes only this ad analysis. The Telegram channel and its data remain untouched.")}
        onClose={() => setDeletingAnalysis(null)}
        onConfirm={() => {
          if (!deletingAnalysis) return;
          return deleteAnalysisMutation.mutateAsync({
            channelId: deletingAnalysis.channel.id,
            analysisId: deletingAnalysis.analysis.id,
          });
        }}
        label={tx("Delete analysis")}
      />
    </>
  );
  return v2 ? <div className={v2Styles.page}>{body}</div> : body;
}
