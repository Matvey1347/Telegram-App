import type { Prisma } from '@prisma/client';
import type { TelegramPublicationSlotOccurrence } from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import { AUTOPILOT_STOCK_CAP } from './telegram-ai-posting-autopilot-policy';
import { telegramAiPostingVisibleText } from './telegram-ai-posting-render';

type Daypart = 'morning' | 'day' | 'evening' | 'night';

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

function greetingDaypart(value: string): Daypart | undefined {
  const greeting = value.toLowerCase().replace(/\s+/gu, ' ').trim();
  // A wish for both a good evening and a peaceful night belongs at 20:10.
  if (
    /добраніч|(?<!\p{L})(?:нічн|ночі|снів|сном)/u.test(greeting) ||
    greeting === 'ніч'
  )
    return 'night';
  if (/вечір|вечора|вечору/u.test(greeting)) return 'evening';
  if (/ранок|ранку|ранков/u.test(greeting)) return 'morning';
  const daytime =
    /(?:доброго|гарного|мирного|благословенного|чудового) дня|добрий день|чудового настрою/u;
  const occasion =
    /святкові листівки|зі? святом|з днем (?:народження|ангела)|з (?:різдвом|новим роком|великоднем)|гарної (?:неділі|суботи)/u;
  if (daytime.test(greeting) || occasion.test(greeting) || greeting === 'день')
    return 'day';
  return undefined;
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
    const greeting = greetingDaypart(`${wish} ${caption}`);
    const rubricDaypart =
      typeof rubric === 'string' ? greetingDaypart(rubric) : undefined;
    // The saved greeting describes the image. An older explicit rubric can supply
    // missing evidence, but contradictory evidence leaves the draft in stock.
    const conflictingRubric =
      !wish && greeting && rubricDaypart && greeting !== rubricDaypart;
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
