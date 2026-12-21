import type { Prisma } from '@prisma/client';
import type { TelegramPublicationSlotOccurrence } from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import { AUTOPILOT_STOCK_CAP } from './telegram-ai-posting-autopilot-policy';
import { HOLIDAY_POSTCARD_RUBRIC } from './telegram-ai-posting-postcard-calendar';
import { telegramAiPostingVisibleText } from './telegram-ai-posting-render';

type Daypart = 'morning' | 'day' | 'evening' | 'night';

const MAX_RECOVERY_ATTEMPTS = 4;

const kyivClock = new Intl.DateTimeFormat('uk-UA', {
  timeZone: 'Europe/Kyiv',
  hourCycle: 'h23',
  hour: '2-digit',
  minute: '2-digit',
});
const slotDayparts = new Map<string, Daypart>([
  ['09:10', 'morning'],
  ['12:10', 'day'],
  ['13:10', 'day'],
  ['16:10', 'day'],
  ['17:10', 'evening'],
  ['20:10', 'night'],
]);

export function postcardSlotDaypart(scheduledAt: string) {
  return slotDayparts.get(kyivClock.format(new Date(scheduledAt)));
}

function jsonObject(value: Prisma.JsonValue | undefined) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : undefined;
}

const nightWish =
  /^(?:на )?добраніч|^(?:тиху|спокійну|мирну|гарну|затишну|добру) ніч|^(?:тихої|мирної|доброї|спокійної|гарної|затишної) ночі|^(?:солодких|добрих|гарних|спокійних) снів|^ніч(?:ні|на)?(?: |$)/u;

function greetingDaypart(value: string): Daypart | undefined {
  const greetings = value
    .toLowerCase()
    .split(/[!?.\n]+/u)
    .map((part) =>
      part
        .replace(/^[^\p{L}]+/u, '')
        .replace(/\s+/gu, ' ')
        .trim(),
    )
    .filter(Boolean);
  const greeting = greetings[0] ?? '';
  const evening = /вечір|вечора|вечору/u.test(greeting);
  // A direct night wish can share the evening headline or follow it as its own greeting.
  if (
    nightWish.test(greeting) ||
    (evening &&
      (greeting
        .split(/\s*(?:\/|,|\s(?:та|й|і)\s)\s*/u)
        .slice(1)
        .some((part) => nightWish.test(part)) ||
        nightWish.test(greetings[1] ?? '')))
  )
    return 'night';
  const daytime =
    /^(?:доброго|гарного|мирного|благословенного|чудового)(?: [\p{L}]+){0,3} дня|^добрий день|^чудового настрою/u;
  const occasion =
    /^(?:святкові листівки|зі? святом|з днем \p{L}|з (?:різдвом|новим роком|великоднем)|гарної (?:неділі|суботи))/u;
  if (daytime.test(greeting) || occasion.test(greeting) || greeting === 'день')
    return 'day';
  if (/ранок|ранку|ранков/u.test(greeting)) return 'morning';
  if (evening) return 'evening';
  return undefined;
}

export function postcardRecoveryPlan(
  configuration: Prisma.JsonValue | undefined,
  gaps: TelegramPublicationSlotOccurrence[],
  lastDaypart: unknown,
) {
  const rubrics = jsonObject(configuration)?.rubrics;
  if (!Array.isArray(rubrics)) return undefined;
  const options = new Map<Daypart, { rubricIds: string[]; count: number }>();
  for (const { scheduledAt } of gaps) {
    const daypart = postcardSlotDaypart(scheduledAt);
    if (!daypart) continue;
    const existing = options.get(daypart);
    if (existing) {
      existing.count++;
      continue;
    }
    const rubricIds = rubrics.flatMap((item) => {
      const { id, name } = jsonObject(item) ?? {};
      return typeof id === 'string' &&
        typeof name === 'string' &&
        name !== HOLIDAY_POSTCARD_RUBRIC &&
        greetingDaypart(name) === daypart
        ? [id]
        : [];
    });
    if (rubricIds.length) options.set(daypart, { rubricIds, count: 1 });
  }
  const eligible = [...options];
  if (!eligible.length) return undefined;
  const previous = eligible.findIndex(([daypart]) => daypart === lastDaypart);
  const [daypart, { rubricIds, count }] =
    eligible[(previous + 1) % eligible.length];
  return { daypart, rubricIds, count: Math.min(count, MAX_RECOVERY_ATTEMPTS) };
}

export async function matchAutopilotPostcardSlots(
  prisma: PrismaService,
  draftWhere: Prisma.TelegramManagedPostWhereInput,
  slots: TelegramPublicationSlotOccurrence[],
  used: ReadonlySet<string>,
) {
  const rows = await prisma.telegramManagedPost.findMany({
    where: { ...draftWhere, id: { notIn: [...used] } },
    // Bound the lookback and keep newly generated stock visible behind legacy imports.
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 4 * AUTOPILOT_STOCK_CAP,
    select: {
      id: true,
      text: true,
      aiPostingApprovedWithoutEdits: true,
      aiPostingGeneration: { select: { modelUsage: true } },
    },
  });
  const stock: Record<Daypart, string[]> = {
    morning: [],
    day: [],
    evening: [],
    night: [],
  };
  for (const draft of rows) {
    const usage =
      draft.aiPostingApprovedWithoutEdits === false
        ? undefined
        : jsonObject(draft.aiPostingGeneration?.modelUsage);
    const rubric = jsonObject(
      jsonObject(usage?.editorialMetadata)?.rubric,
    )?.name;
    const wish = typeof usage?.cardWish === 'string' ? usage.cardWish : '';
    const caption = telegramAiPostingVisibleText(draft.text ?? '');
    const letteringDaypart = greetingDaypart(wish);
    const captionDaypart = greetingDaypart(caption);
    const mixedEveningNight =
      [letteringDaypart, captionDaypart].includes('evening') &&
      [letteringDaypart, captionDaypart].includes('night');
    const greeting = mixedEveningNight
      ? 'night'
      : (letteringDaypart ?? captionDaypart);
    const rubricDaypart =
      typeof rubric === 'string' ? greetingDaypart(rubric) : undefined;
    // The saved greeting describes the image. An older explicit rubric can supply
    // missing evidence, but contradictory evidence leaves the draft in stock.
    const conflictingRubric =
      !letteringDaypart &&
      greeting &&
      rubricDaypart &&
      greeting !== rubricDaypart;
    if (
      conflictingRubric &&
      !(greeting === 'night' && rubricDaypart === 'evening')
    )
      continue;
    const daypart = greeting ?? rubricDaypart;
    if (daypart) stock[daypart].push(draft.id);
  }
  return slots.flatMap((slot) => {
    const daypart = postcardSlotDaypart(slot.scheduledAt);
    const draft = daypart && stock[daypart].pop();
    return draft ? [{ slot, draft }] : [];
  });
}
