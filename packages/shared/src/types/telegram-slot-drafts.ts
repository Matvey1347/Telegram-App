import type { TelegramPostButtonRows } from "./telegram-post-buttons";
import type { TelegramPostMediaItem } from "./telegram-post-media";

export type TelegramSlotDraft = {
  id: string;
  title: string;
  text: string | null;
  imageUrls: string[];
  mediaItems: TelegramPostMediaItem[];
  buttonRows: TelegramPostButtonRows | null;
};

/** Ready drafts of one channel for one time, the best one first. */
export type TelegramSlotDraftsResult = {
  drafts: TelegramSlotDraft[];
  /** Ready drafts left out: their rubric or format is that of a neighbouring post. */
  sameTypeSkipped: number;
};
