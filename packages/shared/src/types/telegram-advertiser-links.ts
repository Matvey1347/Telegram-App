/** A link a client gave us to advertise, with how recently it was used. */
export type TelegramAdvertiserLink = {
  id: string;
  advertiserId: string;
  /** The client's channel the link leads to. */
  channelName: string;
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
  channelName: string;
  url: string;
  addedOn?: string;
};
