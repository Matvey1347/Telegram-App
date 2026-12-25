"use client";

import { ArrowDownWideNarrow, Plus } from "lucide-react";
import { SectionTabs } from "@/components/layout/v2/section-tabs";
import { Button, PageHeader, Select } from "@/components/ui/v2/primitives";
import type { TelegramChannelsTab } from "../telegram-channels-route-state";
import type { ChannelSort } from "./channel-figures";
import styles from "./channels-v2.module.css";
import { useChannelText } from "./use-channel-text";

/** Title with the sorting, section tabs and the one main button. A missing handler hides its action. */
export function ChannelsHeadV2({ tab, onTab, sort, onSort, onAdd }: {
  tab: TelegramChannelsTab;
  onTab: (tab: TelegramChannelsTab) => void;
  sort: ChannelSort;
  onSort: (sort: ChannelSort) => void;
  /** Adds what the open tab lists: a channel, a network or an account. */
  onAdd?: () => void;
}) {
  const { say } = useChannelText();
  const sorting = say("channelsV2.sorting");
  const sorts: Record<ChannelSort, string> = {
    subscribers: say("channelsV2.subscribers"),
    payback: say("channelsV2.payback"),
    decline: say("channelsV2.decline"),
    content: say("channelsV2.fewPosts"),
  };
  const list = tab === "channels";
  return (
    <>
      <PageHeader
        title={say("channelsV2.channels")}
        filter={list && sort !== "subscribers"
          ? { label: say("channelsV2.first", { what: sorts[sort].toLowerCase() }), clear: () => onSort("subscribers") }
          : undefined}
        action={list ? (
          <Select className={styles.sort} aria-label={sorting} value={sort} onChange={(event) => onSort(event.target.value as ChannelSort)}
            trigger={<><ArrowDownWideNarrow size={18} aria-hidden />{sorting}</>}>
            {(Object.keys(sorts) as ChannelSort[]).map((value) => <option key={value} value={value}>{sorts[value]}</option>)}
          </Select>
        ) : undefined}
      />
      <SectionTabs
        label={say("channelsV2.channels")}
        tabs={([["channels", say("channelsV2.channels")], ["networks", say("channelsV2.networks")], ["accounts", say("channelsV2.accounts")]] as const)
          .map(([id, label]) => ({ id, label, active: tab === id, onSelect: () => onTab(id) }))}
      />
      {onAdd ? (
        <Button className={styles.cta} onClick={onAdd}>
          <Plus size={20} aria-hidden />
          {list ? say("channelsV2.addChannel") : tab === "networks" ? say("channelsV2.createNetwork") : say("channelsV2.connectAccount")}
        </Button>
      ) : null}
    </>
  );
}
