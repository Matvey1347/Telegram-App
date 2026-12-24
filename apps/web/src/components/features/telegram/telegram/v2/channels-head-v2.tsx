"use client";

import { Archive, ArrowDownWideNarrow, Download, Plus, RefreshCw } from "lucide-react";
import { SectionTabs } from "@/components/layout/v2/section-tabs";
import { CardMenuAction } from "@/components/ui/card-actions-menu";
import { Button, PageHeader } from "@/components/ui/v2/primitives";
import type { TelegramChannelLifecycleFilter, TelegramChannelsTab } from "../telegram-channels-route-state";
import type { ChannelSort } from "./channel-figures";
import styles from "./channels-v2.module.css";
import { useChannelText } from "./use-channel-text";

/** Title with "⋯", section tabs and the one main button. A missing handler hides its action. */
export function ChannelsHeadV2({ tab, onTab, lifecycle, onLifecycle, archivedCount, sort, onSort, onAdd, onSyncAll, onExport }: {
  tab: TelegramChannelsTab;
  onTab: (tab: TelegramChannelsTab) => void;
  lifecycle: TelegramChannelLifecycleFilter;
  onLifecycle: (lifecycle: TelegramChannelLifecycleFilter) => void;
  archivedCount?: number;
  sort: ChannelSort;
  onSort: (sort: ChannelSort) => void;
  /** Adds what the open tab lists: a channel, a network or an account. */
  onAdd?: () => void;
  onSyncAll: () => void;
  onExport?: () => void;
}) {
  const { t } = useChannelText();
  const archive = lifecycle === "archive";
  const sorts: Record<ChannelSort, string> = {
    subscribers: t("Сначала большие", "Largest first"),
    payback: t("Сначала окупаемость", "Best payback first"),
    decline: t("Сначала просадка", "Biggest decline first"),
    content: t("Сначала мало постов", "Least content first"),
  };
  const filter = archive
    ? { label: t("архив", "archive"), clear: () => onLifecycle("active") }
    : sort !== "subscribers" ? { label: sorts[sort], clear: () => onSort("subscribers") } : undefined;
  return (
    <>
      <PageHeader
        title={t("Каналы", "Channels")}
        filter={tab === "channels" ? filter : undefined}
        menu={tab === "channels" ? {
          label: t("Ещё", "More"),
          children: <>
            {(Object.keys(sorts) as ChannelSort[]).filter((key) => key !== sort).map((key) => (
              <CardMenuAction key={key} label={sorts[key]} icon={<ArrowDownWideNarrow size={16} />} onClick={() => onSort(key)} />
            ))}
            <div className="my-1 border-t border-neutral-800" />
            <CardMenuAction label={t("Синхронизировать всё", "Sync all channels")} icon={<RefreshCw size={16} />} onClick={onSyncAll} />
            <CardMenuAction
              label={archive ? t("Показать активные", "Show active") : `${t("Показать архив", "Show archive")} (${archivedCount ?? 0})`}
              icon={<Archive size={16} />}
              onClick={() => onLifecycle(archive ? "active" : "archive")}
            />
            <CardMenuAction label={t("Экспорт каналов", "Export channels")} icon={<Download size={16} />} disabled={!onExport} onClick={onExport} />
          </>,
        } : undefined}
      />
      <SectionTabs
        label={t("Каналы", "Channels")}
        tabs={([["channels", t("Каналы", "Channels")], ["networks", t("Сети", "Networks")], ["accounts", t("Аккаунты", "Accounts")]] as const)
          .map(([id, label]) => ({ id, label, active: tab === id, onSelect: () => onTab(id) }))}
      />
      {onAdd ? (
        <Button className={styles.cta} onClick={onAdd}>
          <Plus size={20} aria-hidden />
          {tab === "channels" ? t("Добавить канал", "Add channel") : tab === "networks" ? t("Создать сеть", "Create network") : t("Подключить аккаунт", "Connect account")}
        </Button>
      ) : null}
    </>
  );
}
