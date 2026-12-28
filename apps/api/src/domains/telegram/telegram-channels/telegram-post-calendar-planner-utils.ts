import type {
  TelegramPostPlannerFormat,
  TelegramPostPlannerSlot,
} from '@prisma/client';
import type { TelegramPostPlannerAssignment } from '@telegram-system/shared';
import { utcDateKey } from '../telegram-ad-sales/domain/timezone';
import { telegramPostsBadRequest } from './telegram-posts.errors';

export const serializePlannerFormat = (format: TelegramPostPlannerFormat) => ({
  id: format.id,
  telegramChannelId: format.telegramChannelId,
  name: format.name,
  description: format.description,
  icon: format.icon,
  position: format.position,
  isActive: format.isActive,
});

export const serializePlannerSlot = (slot: TelegramPostPlannerSlot) => ({
  id: slot.id,
  telegramChannelId: slot.telegramChannelId,
  formatId: slot.formatId,
  postGroupIds: slot.postGroupIds,
  weekday: slot.weekday,
  time: slot.time,
  timezone: slot.timezone,
  position: slot.position,
  isActive: slot.isActive,
});

export const plannerDateKeyFromInput = (value: string, timezone: string) => {
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw telegramPostsBadRequest(
      'TELEGRAM_POST_PLANNER_RANGE_INVALID',
      'Planner date is invalid',
      { value },
    );
  }
  return utcDateKey(parsed, timezone);
};

export const plannerDateKeys = (from: string, to: string) => {
  const dates: string[] = [];
  let cursor = new Date(`${from}T00:00:00.000Z`);
  const end = new Date(`${to}T00:00:00.000Z`);
  while (cursor <= end) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor = new Date(cursor.getTime() + 24 * 60 * 60 * 1000);
  }
  return dates;
};

export const plannerWeekday = (dateKey: string) =>
  new Date(`${dateKey}T00:00:00.000Z`).getUTCDay();

export const rotatePlannerItems = <T>(items: T[], offset: number) => {
  if (!items.length) return [];
  const normalized = offset % items.length;
  return [...items.slice(normalized), ...items.slice(0, normalized)];
};

export const plannerPostMatchesSlot = (
  post: { groupId: string | null },
  slot: Pick<TelegramPostPlannerSlot, 'postGroupIds'>,
) =>
  !slot.postGroupIds.length ||
  (post.groupId != null && slot.postGroupIds.includes(post.groupId));

export const plannerSlotConstraintScore = (
  slot: Pick<TelegramPostPlannerSlot, 'postGroupIds'>,
) => slot.postGroupIds.length || Number.MAX_SAFE_INTEGER;

export const pickPlannerPostForSlot = <T extends { groupId: string | null }>(
  posts: T[],
  slot: Pick<TelegramPostPlannerSlot, 'postGroupIds'>,
) => posts.findIndex((post) => plannerPostMatchesSlot(post, slot));

export const plannerAssignment = (
  post: { id: string; title: string; groupId: string | null },
  slot: { id: string; formatId: string | null; date: string },
  scheduledAt: Date,
): TelegramPostPlannerAssignment => ({
  postId: post.id,
  title: post.title,
  scheduledAt: scheduledAt.toISOString(),
  date: slot.date,
  slotId: slot.id,
  formatId: slot.formatId,
  groupId: post.groupId,
  provenance: {
    planner: 'telegram_posts_auto_calendar',
    reason: 'matched_active_slot',
    slotId: slot.id,
    formatId: slot.formatId,
    groupId: post.groupId,
    generatedAt: new Date().toISOString(),
  },
});

export function orderSlotsByFormatWeights<
  T extends TelegramPostPlannerSlot & { scheduledAt: Date },
>(slots: T[], formatWeights: Map<string, number>) {
  if (!formatWeights.size) return slots;
  const slotsByFormat = new Map<string, T[]>();
  const unformattedSlots: T[] = [];
  for (const slot of slots) {
    if (!slot.formatId) {
      unformattedSlots.push(slot);
      continue;
    }
    const weight = formatWeights.get(slot.formatId) ?? 100;
    if (weight <= 0) continue;
    const current = slotsByFormat.get(slot.formatId) ?? [];
    current.push(slot);
    slotsByFormat.set(slot.formatId, current);
  }
  const entries = [...slotsByFormat.entries()].map(([formatId, items]) => ({
    formatId,
    weight: formatWeights.get(formatId) ?? 100,
    items,
  }));
  if (!entries.length) return unformattedSlots;
  const weightedQueue = entries.flatMap((entry) =>
    Array.from(
      { length: Math.max(1, Math.round(entry.weight / 10)) },
      () => entry,
    ),
  );
  const ordered: T[] = [];
  let guard = 0;
  while (entries.some((entry) => entry.items.length) && guard < 10000) {
    const entry = weightedQueue[guard % weightedQueue.length];
    const next = entry.items.shift();
    if (next) ordered.push(next);
    guard += 1;
  }
  return [...ordered, ...unformattedSlots];
}
