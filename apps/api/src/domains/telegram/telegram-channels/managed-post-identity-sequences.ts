import { TelegramManagedPostOrigin } from '@prisma/client';
import {
  normalizeManagedPostMarkup,
  normalizeTelegramPlainText,
} from './telegram-managed-post-identity-text';
import type {
  IdentityCandidate,
  ManagedPostIdentityMessage,
} from './telegram-managed-post-identity.service';

export type SequenceMatch = {
  messageIds: string[];
  matchedMessage: ManagedPostIdentityMessage;
};

const PUBLICATION_MATCH_WINDOW_MS = 6 * 60 * 60 * 1000;

export function publishedIdentityMatches(
  post: IdentityCandidate,
  recentPublished: ManagedPostIdentityMessage[],
): SequenceMatch[] {
  const expected = normalizeManagedPostMarkup(post.text ?? '');
  if (!expected) return [];
  const ordered = [...recentPublished].sort(
    (left, right) => Number(left.id) - Number(right.id),
  );
  return collectSequenceMatches(
    post,
    ordered,
    expected,
    PUBLICATION_MATCH_WINDOW_MS,
  );
}

/**
 * Every run of consecutive published messages whose visible text, media and
 * time equal the post: the candidates `selectPublishedIdentityMatch` chooses
 * among. `ordered` is sorted by message id, `expected` the normalized text.
 */
export function collectSequenceMatches(
  post: IdentityCandidate,
  ordered: ManagedPostIdentityMessage[],
  expected: string,
  publicationMatchWindowMs: number,
): SequenceMatch[] {
  const matches: SequenceMatch[] = [];
  for (let start = 0; start < ordered.length; start += 1) {
    for (
      let end = start;
      end < Math.min(ordered.length, start + post.imageCount + 10);
      end += 1
    ) {
      const sequence = ordered.slice(start, end + 1);
      const dated = sequence.filter((message) => message.date);
      if (
        dated.length > 1 &&
        new Date(dated[dated.length - 1].date!).getTime() -
          new Date(dated[0].date!).getTime() >
          120_000
      ) {
        break;
      }
      const visible = sequence
        .map((message) => message.text || '')
        .filter(Boolean)
        .join('\n\n');
      if (normalizeTelegramPlainText(visible) !== expected) continue;
      const matched = sequence.findLast((message) => Boolean(message.text));
      if (!matched) continue;
      if (post.scheduledAt && matched.date) {
        const distance = Math.abs(
          new Date(matched.date).getTime() - post.scheduledAt.getTime(),
        );
        const matchWindowMs =
          post.origin === TelegramManagedPostOrigin.TELEGRAM
            ? 24 * 60 * 60_000
            : publicationMatchWindowMs;
        if (distance > matchWindowMs) continue;
      }
      const media = sequence.filter((message) => message.hasMedia);
      // Telegram reports generated link previews as media too. A text-only
      // managed post can therefore have remote media without containing an
      // uploaded image; exact text and publication time still identify it.
      if (post.imageCount > 0 && media.length !== post.imageCount) continue;
      if (
        post.imageCount > 1 &&
        media.some((message) => message.groupedId) &&
        new Set(media.map((message) => message.groupedId)).size !== 1
      ) {
        continue;
      }
      if (
        post.publishMode === 'IMAGES_THEN_TEXT' &&
        post.imageCount > 0 &&
        !sequence.some((message) => !message.hasMedia && message.text)
      ) {
        continue;
      }
      matches.push({
        messageIds: sequence.map((message) => message.id),
        matchedMessage: matched,
      });
    }
  }
  return matches;
}
