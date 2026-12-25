/** A link a client gave us to advertise, with how recently it was used. */
export type TelegramAdvertiserLink = {
  id: string;
  advertiserId: string;
  /** The client's channel the link leads to. */
  channelName: string;
  /** The saved channel it belongs to; a link from before channels has none. */
  channelId?: string | null;
  /** What we call this link among the others of its channel. */
  name?: string | null;
  /** The day the client gave it, `YYYY-MM-DD`. */
  addedOn: string;
  url: string;
  archivedAt: string | null;
  /** Latest placement that really went out with this link. */
  lastUsedAt: string | null;
  /** Nearest placement still waiting to go out with it. */
  plannedAt: string | null;
};

export type TelegramAdvertiserLinkInput = {
  /** Needed only without `channelId`: a saved channel has its own name. */
  channelName?: string;
  channelId?: string;
  name?: string | null;
  url: string;
  addedOn?: string;
};

/** A channel of a client with every live link that leads to it. */
export type TelegramAdvertiserChannel = {
  id: string;
  advertiserId: string;
  title: string;
  photoUrl: string | null;
  /** The same channel in our own list, when it is there. */
  telegramChannelId: string | null;
  /** Whether an account of the workspace can make links there; null while unknown. */
  access: "ADMIN" | "NONE" | null;
  /** When `access` was last established; a check that failed leaves both as they were. */
  accessCheckedAt: string | null;
  archivedAt: string | null;
  /** Over all of its links, archived ones too. */
  lastUsedAt: string | null;
  plannedAt: string | null;
  links: TelegramAdvertiserLink[];
};

/** Why the link did not show its channel. */
export type TelegramAdvertiserChannelProblem =
  | "EXPIRED"
  | "NOT_FOUND"
  | "LIMITED"
  | "UNAVAILABLE"
  | "NO_ACCOUNT"
  /** Every connected account publishes, and those are never used to look around. */
  | "ACCOUNTS_PUBLISH"
  | "NOT_TELEGRAM";

/** Sent as `code` of the 422 answer: the person has to name the channel. */
export const CLIENT_CHANNEL_NAME_REQUIRED = "CHANNEL_NAME_REQUIRED";

export type TelegramAdvertiserChannelCheck = {
  channel: TelegramAdvertiserChannel;
  problem: TelegramAdvertiserChannelProblem | null;
};

/** A channel is saved together with its first link. */
export type TelegramAdvertiserChannelInput = {
  /** Left out, the name is read from Telegram by the link. */
  title?: string;
  url: string;
  linkName?: string | null;
  addedOn?: string;
};
