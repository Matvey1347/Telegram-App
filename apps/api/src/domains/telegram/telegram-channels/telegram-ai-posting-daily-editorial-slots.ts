import type { Prisma } from '@prisma/client';
import type { TelegramPublicationSlotOccurrence } from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import { AUTOPILOT_STOCK_CAP } from './telegram-ai-posting-autopilot-policy';
import { localPostingLengthId } from './telegram-ai-posting-length-id';
import { telegramAiPostingAuthoredCharacters } from './telegram-ai-posting-render';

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
    match(text: string, declared?: string) {
      const count = telegramAiPostingAuthoredCharacters(text, ending);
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
  const rows = await prisma.telegramManagedPost.findMany({
    where: { ...draftWhere, id: { notIn: [...used] } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 4 * AUTOPILOT_STOCK_CAP,
    select: {
      id: true,
      text: true,
      aiPostingLengthId: true,
      aiPostingApprovedWithoutEdits: true,
      aiPostingGeneration: { select: { modelUsage: true } },
    },
  });
  const stock = new Map<string, string[]>();
  for (const draft of rows) {
    const metadata = object(
      object(draft.aiPostingGeneration?.modelUsage)?.editorialMetadata,
    );
    const generatedLength =
      draft.aiPostingApprovedWithoutEdits !== false
        ? object(metadata?.length)?.id
        : undefined;
    const declared = draft.aiPostingLengthId ?? generatedLength;
    const length = profile.match(
      draft.text ?? '',
      typeof declared === 'string'
        ? localPostingLengthId(channelId, declared)
        : undefined,
    );
    if (!length) continue;
    const ids = stock.get(length) ?? [];
    ids.push(draft.id);
    stock.set(length, ids);
  }
  return slots.flatMap((slot) => {
    const length = dailyEditorialSlotLength(slot.scheduledAt);
    const draft = length && stock.get(length)?.pop();
    return draft ? [{ slot, draft }] : [];
  });
}
