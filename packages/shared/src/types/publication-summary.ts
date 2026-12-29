/** One line of the publications summary: what a channel has in stock and what a post costs. */
export type PublicationSummaryChannel = {
  id: string;
  title: string;
  photoUrl: string | null;
  currentSubscribersCount: number | null;
  isTest: boolean;
  /** Its publications open only when the workspace can post there. */
  canPostMessages: boolean;
  drafts: number;
  /** Future posts our bot will send. */
  scheduledByBot: number;
  scheduledByBotUntil: string | null;
  /** Future posts Telegram itself holds, and those without a recorded sender; neither is in the two fields above. */
  scheduledInTelegram: number;
  scheduledUnknown: number;
  /** Only with the right to see AI costs. `average` is null without generations or when one of them has no price. */
  postCost?: { generated: number; average: string | null };
};

export type PublicationSummary = {
  cost?: { currency: "USD"; days: number };
  channels: PublicationSummaryChannel[];
};
