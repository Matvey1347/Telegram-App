import { Prisma } from '@prisma/client';
import type { TelegramPublicationSlotOccurrence } from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import { DEFAULT_AUTOPILOT_STOCK_TARGET } from './telegram-ai-posting-autopilot-policy';
import { localPostingLengthId } from './telegram-ai-posting-length-id';
import {
  emojiVoteRubric,
  telegramAiPostingAuthoredCharacters,
  telegramAiPostingTextFingerprint,
} from './telegram-ai-posting-render';

const kyivClock = new Intl.DateTimeFormat('uk-UA', {
  timeZone: 'Europe/Kyiv',
  hourCycle: 'h23',
  hour: '2-digit',
  minute: '2-digit',
});
const slotLengths = new Map([
  ['09:10', 'ultra-short'],
  ['12:10', 'long'],
  ['17:10', 'short'],
  ['20:10', 'medium'],
]);

export function dailyEditorialSlotLength(scheduledAt: string) {
  return slotLengths.get(kyivClock.format(new Date(scheduledAt)));
}

export function hasDailyEditorialPlan(
  occurrences: TelegramPublicationSlotOccurrence[],
) {
  const lengthsBySlot = new Map<string, string>();
  for (const slot of occurrences) {
    if (slot.kind !== 'CONTENT' || slot.isOptional) continue;
    const length = dailyEditorialSlotLength(slot.scheduledAt);
    const previous = lengthsBySlot.get(slot.slotId);
    if (!length || (previous && previous !== length)) return false;
    lengthsBySlot.set(slot.slotId, length);
  }
  return (
    lengthsBySlot.size === slotLengths.size &&
    new Set(lengthsBySlot.values()).size === slotLengths.size
  );
}

function object(value: Prisma.JsonValue | undefined) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : undefined;
}

export function dailyEditorialProfile(
  configuration: Prisma.JsonValue | undefined,
  defaultEnding: string,
) {
  const config = object(configuration);
  const ending =
    typeof config?.ending === 'string' && config.ending.trim()
      ? config.ending
      : defaultEnding;
  const ranges = new Map<string, { min: number; max: number }>();
  for (const row of Array.isArray(config?.lengths) ? config.lengths : []) {
    const { id, minCharacters, maxCharacters } = object(row) ?? {};
    if (
      typeof id === 'string' &&
      typeof minCharacters === 'number' &&
      (maxCharacters == null || typeof maxCharacters === 'number')
    )
      ranges.set(id, { min: minCharacters, max: maxCharacters ?? Infinity });
  }
  return {
    hasLength: (id: string) => ranges.has(id),
    match(
      text: string,
      declared?: string,
      generatedRubric?: string | null,
      metadata?: Record<string, unknown> | null,
    ) {
      const emoji =
        config?.emojiPolicy === 'end' &&
        !emojiVoteRubric.test(generatedRubric ?? '')
          ? 'end'
          : 'start';
      const measured = metadata?.authoredCharacters;
      const count =
        typeof measured === 'number' &&
        Number.isSafeInteger(measured) &&
        metadata?.authoredTextFingerprint ===
          telegramAiPostingTextFingerprint(text)
          ? measured
          : telegramAiPostingAuthoredCharacters(
              text,
              ending,
              generatedRubric === undefined ? undefined : emoji,
            );
      if (!count) return undefined;
      const candidates = [...ranges].filter(
        ([, { min, max }]) => min <= count && count <= max,
      );
      if (declared) return candidates.find(([id]) => id === declared)?.[0];
      return candidates.length === 1 ? candidates[0][0] : undefined;
    },
  };
}

export async function matchDailyEditorialSlots(
  prisma: PrismaService,
  draftWhere: Prisma.TelegramManagedPostWhereInput,
  channelId: string,
  slots: TelegramPublicationSlotOccurrence[],
  used: ReadonlySet<string>,
  profile: ReturnType<typeof dailyEditorialProfile>,
) {
  const stock = new Map<string, { draft: string; expectedUpdatedAt: Date }[]>();
  const demand = new Map<string, number>();
  for (const slot of slots) {
    const length = dailyEditorialSlotLength(slot.scheduledAt);
    if (length && profile.hasLength(length))
      demand.set(length, (demand.get(length) ?? 0) + 1);
  }
  const take = 4 * DEFAULT_AUTOPILOT_STOCK_TARGET;
  let cursor: string | undefined;
  while (demand.size) {
    const rows = await prisma.telegramManagedPost.findMany({
      where: {
        id: { notIn: [...used] },
        AND: [
          draftWhere,
          {
            OR: [
              { buttonRows: { equals: Prisma.AnyNull } },
              { buttonRows: { equals: [] } },
            ],
          },
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      take,
      select: {
        id: true,
        text: true,
        updatedAt: true,
        aiPostingLengthId: true,
        aiPostingApprovedWithoutEdits: true,
        aiPostingGeneration: { select: { modelUsage: true } },
      },
    });
    const lastId = rows.at(-1)?.id;
    for (const draft of rows.reverse()) {
      const metadata = object(
        object(draft.aiPostingGeneration?.modelUsage)?.editorialMetadata,
      );
      const generated =
        Boolean(draft.aiPostingGeneration) &&
        draft.aiPostingApprovedWithoutEdits !== false;
      const generatedLength = generated
        ? object(metadata?.length)?.id
        : undefined;
      const rubricName = object(metadata?.rubric)?.name;
      const declared = draft.aiPostingLengthId ?? generatedLength;
      const length = profile.match(
        draft.text ?? '',
        typeof declared === 'string'
          ? localPostingLengthId(channelId, declared)
          : undefined,
        generated
          ? typeof rubricName === 'string'
            ? rubricName
            : null
          : undefined,
        generated ? metadata : undefined,
      );
      if (!length || !demand.has(length)) continue;
      const ids = stock.get(length) ?? [];
      ids.push({ draft: draft.id, expectedUpdatedAt: draft.updatedAt });
      stock.set(length, ids);
      const remaining = demand.get(length)! - 1;
      if (remaining) demand.set(length, remaining);
      else demand.delete(length);
    }
    if (rows.length < take) break;
    cursor = lastId;
  }
  return slots.flatMap((slot) => {
    const length = dailyEditorialSlotLength(slot.scheduledAt);
    const draft = length && stock.get(length)?.shift();
    return draft ? [{ slot, ...draft }] : [];
  });
}
