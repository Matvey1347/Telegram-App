"use client";

import dynamic from "next/dynamic";
import { type ComponentProps, type ReactNode, useState } from "react";
import type { CurrencySettings, TelegramChannel } from "@/lib/api";
import { getOverallChannelSettingsCompletion } from "../channel-settings-completion";
import type { ChannelFigures } from "./channel-figures";
import { SlotTimes } from "./channel-live-facts";
import { ActionRow, autopilotSay } from "./channel-parts";
import styles from "./channels-v2.module.css";
import type { ChannelText } from "./use-channel-text";

const SettingsModal = dynamic(() => import("../channel-settings-modal").then((module) => module.ChannelSettingsModal), { ssr: false, loading: () => null });
type Tab = NonNullable<ComponentProps<typeof SettingsModal>["initialTab"]>;

/** Groups of settings as lines; each opens the existing settings form on its part. */
export function ChannelSettingsV2({ channel, figures, text, currencySettings }: {
  channel: TelegramChannel;
  figures: ChannelFigures;
  text: ChannelText;
  currencySettings?: CurrencySettings | null;
}) {
  const { say, money } = text;
  const [tab, setTab] = useState<Tab>();
  const { owned } = figures;
  const ready = getOverallChannelSettingsCompletion(channel, { includeBot: owned }).percent;
  const cpm = Number(channel.adBaseCpm);
  const currency = channel.adBaseCurrency || figures.currency;
  const prices = figures.prices.flatMap(({ price }) => price ? [money(price, figures.priceCurrency)] : []);
  const rows: ([Tab, string, ReactNode] | false)[] = [
    owned && ["bot", say("channelsV2.publishing"), figures.botMissing ? say("channelsV2.botMissing") : [say("channelsV2.botConnected"), autopilotSay(figures, text, true)].filter(Boolean).join(", ")],
    ["economics", say("channelsV2.prices"), prices.join(", ") || say("channelsV2.noPrices")],
    ["economics", say("channelsV2.economics"), cpm > 0 ? `CPM ${money(cpm, currency)}` : say("channelsV2.noCpm")],
    ["appearance", say("channelsV2.appearance"), channel.defaultInviteLinkId ? say("channelsV2.linkChosen") : say("channelsV2.linkNotChosen")],
    ["sources", say("channelsV2.sync"), channel.autoSyncEnabled === false ? say("channelsV2.manualOnly") : say("channelsV2.updatesItself")],
    ["schedule", say("channelsV2.slots"), channel.preview?.hasPublicationSchedule ? <SlotTimes channelId={channel.id} text={text} /> : say("channelsV2.scheduleNotChosen")],
  ];
  return (
    <>
      <p className={styles.note}>{say("channelsV2.setUp", { percent: ready })}</p>
      {rows.map((row) => row ? <ActionRow key={row[1]} title={row[1]} caption={row[2]} onClick={() => setTab(row[0])} /> : null)}
      {tab ? <SettingsModal channel={channel} currencySettings={currencySettings} canManageBot={owned} initialTab={tab} onClose={() => setTab(undefined)} /> : null}
    </>
  );
}
