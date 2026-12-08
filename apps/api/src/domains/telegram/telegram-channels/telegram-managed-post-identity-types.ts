import type { TelegramManagedPostOrigin } from '@prisma/client';

export type ManagedPostIdentityMessage = {
  id: string;
  text: string;
  date: string | null;
  hasMedia: boolean;
  groupedId: string | null;
  html?: string;
};

export type IdentityCandidate = {
  text: string | null;
  imageCount: number;
  publishMode: string | null;
  scheduledAt: Date | null;
  origin?: TelegramManagedPostOrigin;
};

export type ManagedPostIdentityReconcileSummary = {
  checked: number;
  verified: number;
  corrected: number;
  manualMismatch: number;
  missing: number;
  skipped: number;
};
