import type { ToastItem } from "@/components/ui/primitives";

type ToastTone = NonNullable<ToastItem["tone"]>;

export type OperationEntry = {
  id: string;
  title?: string;
  message: string;
  tone: ToastTone;
  iconEmoji?: string;
  iconUrl?: string;
  progress?: { current: number; total: number };
  progressSummary?: { successful: number; failed: number };
  cancelable?: boolean;
  details?: string;
  createdAt: number;
};


export function mapOperationToastItems(entries: OperationEntry[]): ToastItem[] {
  return [...entries]
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((entry) => ({
      id: entry.id,
      title: entry.title,
      message: entry.message,
      tone: entry.tone,
      iconEmoji: entry.iconEmoji,
      iconUrl: entry.iconUrl,
      progress: entry.progress,
      progressSummary: entry.progressSummary,
      cancelable: entry.cancelable,
      details: entry.details,
    }));
}
