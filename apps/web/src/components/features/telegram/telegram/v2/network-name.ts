import type { TelegramChannelNetwork } from "@/lib/api";
import type { ChannelText } from "./use-channel-text";

/** The system network is stored as "All" for every workspace; its own names stay as typed. */
export const networkName = ({ isSystem, name }: Pick<TelegramChannelNetwork, "isSystem" | "name">, { say }: ChannelText) =>
  isSystem && name === "All" ? say("channelsV2.allChannels") : name;
