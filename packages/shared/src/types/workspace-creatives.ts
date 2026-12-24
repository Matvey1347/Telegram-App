import type { TelegramSystemBotPostDraft } from "./telegram-system-bot";

export type WorkspaceCreativePost = Omit<
  TelegramSystemBotPostDraft,
  "title" | "formattedHtml"
>;

export const creativeSections = ["good", "bad", "attempt", "mentor"] as const;
export const creativeTargets = ["externalProduct", "channel"] as const;
export const creativeFileTypes = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "video/mp4",
  "video/webm",
] as const;
export const creativeFileSizeLimit = 10 * 1024 * 1024;

export type CreativeSection = (typeof creativeSections)[number];
export type CreativeTarget = (typeof creativeTargets)[number];
export type CreativeFileType = (typeof creativeFileTypes)[number];

export interface CreativeComment {
  id: string;
  text: string;
}

export interface WorkspaceCreative {
  id: string;
  section: CreativeSection;
  target: CreativeTarget | null;
  title: string;
  text: string;
  sourceUrl: string | null;
  post?: WorkspaceCreativePost;
  attachment: { name: string; mimeType: string } | null;
  comments: CreativeComment[];
  /** Verdict from the funnel of the campaigns that used this creative (list only). */
  performanceVerdict?: 'good' | 'bad' | 'insufficient_data';
  /** Funnel step that loses most (list only). */
  performanceBottleneck?: {
    bottleneck: 'views_to_requests' | 'requests_to_subscribers' | 'subscribers_to_retained' | null;
    status: 'ok' | 'bottleneck' | 'insufficient_data';
  } | null;
  /** The same verdict per channel the creative ran in (list only). */
  performanceChannels?: Array<{
    telegramChannelId: string;
    title: string;
    verdict: 'good' | 'bad' | 'insufficient_data';
  }>;
}

export interface WorkspaceCreativePage {
  items: WorkspaceCreative[];
  nextCursor: string | null;
}

export interface CreateWorkspaceCreative {
  section: CreativeSection;
  target?: CreativeTarget;
  title: string;
  text?: string;
  post?: WorkspaceCreativePost;
  sourceUrl?: string;
  mentorComment?: string;
}
