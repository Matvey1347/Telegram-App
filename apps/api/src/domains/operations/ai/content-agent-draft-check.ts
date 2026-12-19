import type { ContentInsights } from './content-agent-insights';

export const TEXT_LIMIT = 4096;
export const CAPTION_LIMIT = 1024;

export interface ContentDraft {
  text: string;
  hasMedia: boolean;
  scheduledAt?: Date;
}

export type ContentDraftIssueCode =
  | 'EMPTY_TEXT'
  | 'TOO_LONG'
  | 'OFF_BEST_HOUR'
  | 'MEDIA_RECOMMENDED';

export interface ContentDraftIssue {
  code: ContentDraftIssueCode;
  severity: 'error' | 'warning';
  message: string;
}

export interface ContentDraftCheck {
  ok: boolean;
  issues: ContentDraftIssue[];
}

/** Deterministic draft check: Telegram limits are errors, insight-based hints are warnings. */
export function checkContentDraft(
  draft: ContentDraft,
  insights: ContentInsights | null,
): ContentDraftCheck {
  const issues: ContentDraftIssue[] = [];
  const text = draft.text.trim();
  if (!text && !draft.hasMedia) {
    issues.push({
      code: 'EMPTY_TEXT',
      severity: 'error',
      message: 'Text is empty',
    });
  }
  const limit = draft.hasMedia ? CAPTION_LIMIT : TEXT_LIMIT;
  const length = [...text].length;
  if (length > limit) {
    issues.push({
      code: 'TOO_LONG',
      severity: 'error',
      message: `Text is ${length} characters, the limit is ${limit}`,
    });
  }
  if (
    insights &&
    draft.scheduledAt &&
    insights.bestHoursUtc.length &&
    !insights.bestHoursUtc.includes(draft.scheduledAt.getUTCHours())
  ) {
    issues.push({
      code: 'OFF_BEST_HOUR',
      severity: 'warning',
      message: `Best UTC hours: ${insights.bestHoursUtc.join(', ')}`,
    });
  }
  if (
    insights?.mediaLift != null &&
    insights.mediaLift > 1 &&
    !draft.hasMedia
  ) {
    issues.push({
      code: 'MEDIA_RECOMMENDED',
      severity: 'warning',
      message: 'Posts with media get more views in this channel',
    });
  }
  return { ok: !issues.some((i) => i.severity === 'error'), issues };
}
