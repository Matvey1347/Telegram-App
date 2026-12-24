"use client";

import { useState } from "react";
import { MoreVertical, Plus } from "lucide-react";
import { SectionTabs } from "@/components/layout/v2/section-tabs";
import { Button, Modal, PageHeader, SegmentedControl } from "@/components/ui/v2/primitives";
import type { TelegramChannelLifecycleFilter, TelegramChannelsTab } from "../telegram-channels-route-state";
import type { ChannelSort } from "./channel-figures";
import { ActionRow } from "./channel-parts";
import styles from "./channels-v2.module.css";
import { useChannelText } from "./use-channel-text";

/** Title with "⋯", section tabs and the one main button. A missing handler hides its action. */
export function ChannelsHeadV2({ tab, onTab, lifecycle, onLifecycle, archivedCount, sort, onSort, onAdd, onSyncAll, onExport, onConnectAccount }: {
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
  onConnectAccount?: () => void;
}) {
  const { t } = useChannelText();
  const [open, setOpen] = useState(false);
  const archive = lifecycle === "archive";
  const first = t("Сначала показать", "Show first");
  const sorts: Record<ChannelSort, string> = {
    subscribers: t("Подписчики", "Subscribers"),
    payback: t("Окупаемость", "Payback"),
    decline: t("Просадка", "Decline"),
    content: t("Мало постов", "Few posts"),
  };
  /** A row of the window: it closes the window and acts. */
  const pick = (action: () => void) => () => { setOpen(false); action(); };
  const filter = archive
    ? { label: t("архив", "archive"), clear: () => onLifecycle("active") }
    : sort !== "subscribers" ? { label: `${t("сначала", "first")}: ${sorts[sort].toLowerCase()}`, clear: () => onSort("subscribers") } : undefined;
  return (
    <>
      <PageHeader
        title={t("Каналы", "Channels")}
        filter={tab === "channels" ? filter : undefined}
        action={tab === "channels" ? (
          <button type="button" className="nx-more grid place-items-center" aria-haspopup="dialog" aria-label={t("Ещё", "More")} onClick={() => setOpen(true)}>
            <MoreVertical size={20} />
          </button>
        ) : undefined}
      />
      <Modal open={open} title={t("Каналы", "Channels")} closeLabel={t("Закрыть", "Close")} onClose={() => setOpen(false)}>
        <div className={styles.sheet}>
          <h3 className={styles.heading}>{first}</h3>
          <SegmentedControl ariaLabel={first} value={sort} onChange={(next) => pick(() => onSort(next))()}
            options={(Object.keys(sorts) as ChannelSort[]).map((value) => ({ value, label: sorts[value] }))} />
          <div className={styles.actions}>
            <ActionRow title={t("Синхронизировать всё", "Sync all channels")} onClick={pick(onSyncAll)} />
            <ActionRow title={archive ? t("Показать активные", "Show active") : t("Показать архив", "Show archive")}
              caption={archive ? undefined : String(archivedCount ?? 0)} onClick={pick(() => onLifecycle(archive ? "active" : "archive"))} />
            {onExport ? <ActionRow title={t("Экспорт каналов", "Export channels")} caption={t("все или выбранные", "all or chosen")} onClick={pick(onExport)} /> : null}
            {onConnectAccount ? <ActionRow title={t("Подключить Telegram-аккаунт", "Connect a Telegram account")} onClick={pick(onConnectAccount)} /> : null}
          </div>
        </div>
      </Modal>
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
