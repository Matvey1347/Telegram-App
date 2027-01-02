/** A link a client gave us to advertise, with how recently it was used. */
export type TelegramAdvertiserLink = {
  id: string;
  advertiserId: string;
  /** The client's channel the link leads to. */
  channelName: string;
  /** The saved channel it belongs to; a link from before channels has none. */
  channelId?: string | null;
  channelPhotoUrl?: string | null;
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
  leadUnitPrice?: string | null;
  leadCurrency?: string | null;
  /** The type of leads creatives that suit the channel; `null` is any. An older API does not send it. */
  promoType?: string | null;
  photoUrl: string | null;
  /** The same channel in our own list, when it is there. */
  telegramChannelId: string | null;
  /**
   * Whether we can work with the channel's invite links, by our own data:
   * "links" when a working account or bot of ours has the right to them, "none"
   * when we know the channel and nobody has it, "unknown" when we do not
   * recognise the channel. An older API does not send it.
   */
  access?: {
    state: "links" | "none" | "unknown";
    through: { kind: "account" | "bot" | "systemBot"; name: string | null }[];
  };
  /** A person said which of the channels we administer it is. An older API does not send it. */
  chosen?: boolean;
  /** What the chosen channel is called in Telegram, while anybody of ours is in it. */
  chosenTitle?: string | null;
  archivedAt: string | null;
  /** Over all of its links, archived ones too. */
  lastUsedAt: string | null;
  plannedAt: string | null;
  links: TelegramAdvertiserLink[];
};

/** Which leads creatives suit a client's channel, and when each of them was there. */
export type TelegramAdvertiserChannelCreatives = {
  promoType: string | null;
  /** Whether the person may change the type: the right to edit this client. */
  canEdit: boolean;
  /** Creatives of placements with any link of this channel; the others were never there. */
  used: { promoId: string; lastUsedAt: string | null; plannedAt: string | null }[];
};

/** The client's price per lead, `null` and `null` when none is set. */
export type TelegramClientLeadPrice = { leadUnitPrice: string | null; leadCurrency: string | null };

/** What Telegram currently shows about a client's channel. */
export type TelegramAdvertiserChannelPage = {
  channelId: string;
  photoUrl: string | null;
  subscribers: number | null;
};

/** The `message` of the 409 answer to a delete: deals keep the link they advertised, so it can only be archived. */
export const CLIENT_LINK_USED = "The link is used in deals";

/** A channel we administer that is not ours: a client's channel may turn out to be it. */
export type TelegramPlacementChannelOption = {
  id: string;
  title: string;
  username: string | null;
  /** Somebody of ours has the right to its invite links. */
  canManageInviteLinks: boolean;
};

/** The `message` of the 409 answer: another channel of the client is already this one. */
export const CLIENT_CHANNEL_TAKEN = "The client already has this channel";

/** Sent as `code` of the 422 answer: Telegram shows no channel by this link, so the person has to name it. */
export const CLIENT_CHANNEL_NAME_REQUIRED = "CHANNEL_NAME_REQUIRED";
export const CLIENT_INVITE_LINK_EXPIRED = "INVITE_LINK_EXPIRED";

/** A channel is saved together with its first link. */
export type TelegramAdvertiserChannelInput = {
  /** Needed only when Telegram's public page does not name the channel. */
  title?: string;
  url: string;
  linkName?: string | null;
  addedOn?: string;
};
