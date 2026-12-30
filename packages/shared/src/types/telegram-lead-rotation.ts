/** Compact buyer and channel data for choosing a leads deal. */
export type TelegramLeadRotationChannel = {
  id: string;
  title: string;
  photoUrl: string | null;
  link: { id: string; url: string } | null;
  lastUsedAt: string | null;
  plannedAt: string | null;
};

export type TelegramLeadRotationClient = {
  id: string;
  displayName: string;
  telegramUsername: string | null;
  photoUrl: string | null;
  totalSalesCount: number;
  leadConfiguration: { hasChannel: boolean; hasPrice: boolean };
  channels: TelegramLeadRotationChannel[];
};
