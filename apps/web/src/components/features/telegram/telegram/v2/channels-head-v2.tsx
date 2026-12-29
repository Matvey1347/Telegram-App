"use client";

import { SectionTabs } from "@/components/layout/v2/section-tabs";
import { AddButton, PageHeader } from "@/components/ui/v2/primitives";
import { SortControl, type SortDirection, useSortText } from "@/components/ui/v2/sort-control";
import type { TelegramChannelsTab } from "../telegram-channels-route-state";
import { type ChannelSort, DEFAULT_DIRECTION } from "./channel-figures";
import { useChannelText } from "./use-channel-text";

/** Title with the sorting, section tabs and the one main button. A missing handler hides its action. */
export function ChannelsHeadV2({ tab, onTab, sort, direction = DEFAULT_DIRECTION[sort], onSort, onAdd }: {
  tab: TelegramChannelsTab;
  onTab: (tab: TelegramChannelsTab) => void;
  sort: ChannelSort;
  direction?: SortDirection;
  /** Without a direction the field keeps the one it had last. */
  onSort: (sort: ChannelSort, direction?: SortDirection) => void;
  /** Adds what the open tab lists: a channel, a network or an account. */
  onAdd?: () => void;
}) {
  const { say } = useChannelText();
  const { sortedBy } = useSortText();
  const sorts: Record<ChannelSort, string> = {
    subscribers: say("channelsV2.subscribers"),
    payback: say("channelsV2.payback"),
    decline: say("channelsV2.decline"),
    content: say("channelsV2.fewPosts"),
  };
  const usual = sort === "subscribers" && direction === DEFAULT_DIRECTION.subscribers;
  const list = tab === "channels";
  return (
    <>
      <PageHeader
        title={say("channelsV2.channels")}
        filter={list && !usual
          ? { label: sortedBy(sorts[sort], direction), clear: () => onSort("subscribers", DEFAULT_DIRECTION.subscribers) }
          : undefined}
        action={list ? (
          <SortControl field={sort} direction={direction} onSort={onSort}
            options={(Object.keys(sorts) as ChannelSort[]).map((value) => ({ value, label: sorts[value] }))} />
        ) : undefined}
      />
      <SectionTabs
        label={say("channelsV2.channels")}
        tabs={([["channels", say("channelsV2.channels")], ["networks", say("channelsV2.networks")], ["accounts", say("channelsV2.accounts")]] as const)
          .map(([id, label]) => ({ id, label, active: tab === id, onSelect: () => onTab(id) }))}
        action={onAdd ? (
          <AddButton onClick={onAdd}
            label={list ? say("channelsV2.addChannel") : tab === "networks" ? say("channelsV2.createNetwork") : say("channelsV2.connectAccount")} />
        ) : undefined}
      />
    </>
  );
}
