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
  const { say } = useChannelText();
  const [open, setOpen] = useState(false);
  const archive = lifecycle === "archive";
  const first = say("channelsV2.showFirst");
  const sorts: Record<ChannelSort, string> = {
    subscribers: say("channelsV2.subscribers"),
    payback: say("channelsV2.payback"),
    decline: say("channelsV2.decline"),
    content: say("channelsV2.fewPosts"),
  };
  /** A row of the window: it closes the window and acts. */
  const pick = (action: () => void) => () => { setOpen(false); action(); };
  const filter = archive
    ? { label: say("channelsV2.archive"), clear: () => onLifecycle("active") }
    : sort !== "subscribers" ? { label: say("channelsV2.first", { what: sorts[sort].toLowerCase() }), clear: () => onSort("subscribers") } : undefined;
  return (
    <>
      <PageHeader
        title={say("channelsV2.channels")}
        filter={tab === "channels" ? filter : undefined}
        action={tab === "channels" ? (
          <button type="button" className="nx-more grid place-items-center" aria-haspopup="dialog" aria-label={say("channelsV2.more")} onClick={() => setOpen(true)}>
            <MoreVertical size={20} />
          </button>
        ) : undefined}
      />
      <Modal open={open} title={say("channelsV2.channels")} closeLabel={say("channelsV2.close")} onClose={() => setOpen(false)}>
        <div className={styles.sheet}>
          <h3 className={styles.heading}>{first}</h3>
          <SegmentedControl ariaLabel={first} value={sort} onChange={(next) => pick(() => onSort(next))()}
            options={(Object.keys(sorts) as ChannelSort[]).map((value) => ({ value, label: sorts[value] }))} />
          <div className={styles.actions}>
            <ActionRow title={say("channelsV2.syncAll")} onClick={pick(onSyncAll)} />
            <ActionRow title={archive ? say("channelsV2.showActive") : say("channelsV2.showArchive")}
              caption={archive ? undefined : String(archivedCount ?? 0)} onClick={pick(() => onLifecycle(archive ? "active" : "archive"))} />
            {onExport ? <ActionRow title={say("channelsV2.export")} caption={say("channelsV2.exportNote")} onClick={pick(onExport)} /> : null}
            {onConnectAccount ? <ActionRow title={say("channelsV2.connectTelegram")} onClick={pick(onConnectAccount)} /> : null}
          </div>
        </div>
      </Modal>
      <SectionTabs
        label={say("channelsV2.channels")}
        tabs={([["channels", say("channelsV2.channels")], ["networks", say("channelsV2.networks")], ["accounts", say("channelsV2.accounts")]] as const)
          .map(([id, label]) => ({ id, label, active: tab === id, onSelect: () => onTab(id) }))}
      />
      {onAdd ? (
        <Button className={styles.cta} onClick={onAdd}>
          <Plus size={20} aria-hidden />
          {tab === "channels" ? say("channelsV2.addChannel") : tab === "networks" ? say("channelsV2.createNetwork") : say("channelsV2.connectAccount")}
        </Button>
      ) : null}
    </>
  );
}
