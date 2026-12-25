/** One line of the publications summary: what a channel has in stock and what a post costs. */
export type PublicationSummaryChannel = {
  id: string;
  title: string;
  photoUrl: string | null;
  currentSubscribersCount: number | null;
  /** Its publications open only when the workspace can post there. */
  canPostMessages: boolean;
  drafts: number;
  /** Future posts our bot will send; posts Telegram itself holds are not counted. */
  scheduledByBot: number;
  scheduledByBotUntil: string | null;
  /** Only with the right to see AI costs. `average` is null without generations or when one of them has no price. */
  postCost?: { generated: number; average: string | null };
};

export type PublicationSummary = {
  cost?: { currency: "USD"; days: number };
  channels: PublicationSummaryChannel[];
};
