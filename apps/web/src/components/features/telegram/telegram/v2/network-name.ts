import type { TelegramChannelNetwork } from "@/lib/api";
import type { ChannelText } from "./use-channel-text";

/** The system network is stored as "All" for every workspace; its own names stay as typed. */
export const networkName = ({ isSystem, name }: Pick<TelegramChannelNetwork, "isSystem" | "name">, { say }: ChannelText) =>
  isSystem && name === "All" ? say("channelsV2.allChannels") : name;

/** The same for the description the system network comes with. */
export const networkAbout = ({ isSystem, description }: Pick<TelegramChannelNetwork, "isSystem" | "description">, { say }: ChannelText) =>
  isSystem && description === "All own channels with analytics or financial activity" ? say("channelsV2.allChannelsAbout") : description;
