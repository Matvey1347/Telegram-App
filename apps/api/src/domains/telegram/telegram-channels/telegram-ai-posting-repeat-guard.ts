import type { PrismaService } from '../../../prisma/prisma.service';
import { telegramAiPostingVisibleText } from './telegram-ai-posting-render';

/** Word TF-IDF cosine from which an automatic draft counts as a repeat; closer calls are let through. */
export const AI_POSTING_REPEAT_SIMILARITY = 0.7;
export const AI_POSTING_REPEAT_CODE = 'AI_POSTING_DUPLICATE_CONTENT';
const YEAR_MS = 365 * 86_400_000;
/** Far above a year of posts of the busiest channel; only bounds the read. */
const MAX_POSTS = 5000;

const words = (text: string) =>
  telegramAiPostingVisibleText(text)
    // Hashtags are shared by many posts and may follow the signature.
    .replace(/#[\p{L}\p{N}_]+/gu, ' ')
    .normalize('NFKD')
    .toLocaleLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .match(/[\p{L}\p{N}]+/gu) ?? [];

export type TelegramAiPostingRepeatGuard = ReturnType<
  typeof createTelegramAiPostingRepeatGuard
>;

/** Compares a draft with the posts of its channel locally, without a model call. */
export function createTelegramAiPostingRepeatGuard(
  posts: readonly string[],
  signature = '',
) {
  const ending = words(signature);
  const documents: Map<string, number>[] = [];
  const frequency = new Map<string, number>();
  /** Kept until the next post changes the word weights: a year of posts is compared many times per batch. */
  let lengths: number[] | null = null;
  const counts = (text: string) => {
    const own = words(text);
    // Every post carries the signature: in a one-line post it would outweigh the text itself.
    const start = own.length - ending.length;
    const body =
      ending.length &&
      start > 0 &&
      ending.every((word, index) => own[start + index] === word)
        ? own.slice(0, start)
        : own;
    const result = new Map<string, number>();
    for (const word of body) result.set(word, (result.get(word) ?? 0) + 1);
    return result;
  };
  const add = (document: Map<string, number>) => {
    if (!document.size) return;
    documents.push(document);
    lengths = null;
    for (const word of document.keys())
      frequency.set(word, (frequency.get(word) ?? 0) + 1);
  };
  posts.forEach((post) => add(counts(post)));
  const isRepeat = (draft: Map<string, number>) => {
    const weight = (word: string, count: number) =>
      count *
      (Math.log((1 + documents.length) / (1 + (frequency.get(word) ?? 0))) + 1);
    const length = (document: Map<string, number>) =>
      Math.sqrt(
        [...document].reduce(
          (sum, [word, count]) => sum + weight(word, count) ** 2,
          0,
        ),
      );
    const draftLength = length(draft);
    const known = (lengths ??= documents.map(length));
    return (
      draftLength > 0 &&
      documents.some((document, index) => {
        let product = 0;
        for (const [word, count] of draft) {
          const other = document.get(word);
          if (other) product += weight(word, count) * weight(word, other);
        }
        return (
          product > 0 &&
          product / (draftLength * known[index]) >= AI_POSTING_REPEAT_SIMILARITY
        );
      })
    );
  };
  return {
    repeats: (text: string) => isRepeat(counts(text)),
    /** Checks and remembers in one step: drafts of a batch are written in parallel. */
    claim: (text: string) => {
      const draft = counts(text);
      if (isRepeat(draft)) return false;
      add(draft);
      return true;
    },
  };
}

export async function readTelegramAiPostingRepeatGuard(
  prisma: PrismaService,
  workspaceId: string,
  telegramChannelId: string,
  signature: string,
  now = new Date(),
) {
  const since = new Date(+now - YEAR_MS);
  const [managed, published] = await Promise.all([
    prisma.telegramManagedPost.findMany({
      where: {
        workspaceId,
        telegramChannelId,
        OR: [
          { status: { in: ['DRAFT', 'SCHEDULED', 'PUBLISHING'] } },
          // The rest of the published posts come from the channel itself below.
          {
            status: 'PUBLISHED',
            telegramPostId: null,
            publishedAt: { gte: since },
          },
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: MAX_POSTS,
      select: { text: true },
    }),
    prisma.telegramPost.findMany({
      where: { workspaceId, telegramChannelId, postDate: { gte: since } },
      orderBy: { postDate: 'desc' },
      take: MAX_POSTS,
      select: { text: true },
    }),
  ]);
  return createTelegramAiPostingRepeatGuard(
    [...managed, ...published].flatMap(({ text }) => (text ? [text] : [])),
    signature,
  );
}
