export type TelegramAdvertiserRegionalGrid = {
  id: string;
  entries: Array<{
    id: string;
    channelId: string;
    region: string;
    isPrimary: boolean;
    verificationStatus: string;
    channel: { title: string; archivedAt: string | null };
    link: { url: string; archivedAt: string | null };
  }>;
};

export type TelegramRegionalInspection =
  | { state: 'known' | 'unknown'; title: string | null; entryId: string }
  | { state: 'mismatch'; title: string }
  | { state: 'invalid' }
  | { state: 'wait' | 'flood'; retryAfterSeconds: number };

export type TelegramRegionalGridEdit = { entryId: string; title: string; region: string };
