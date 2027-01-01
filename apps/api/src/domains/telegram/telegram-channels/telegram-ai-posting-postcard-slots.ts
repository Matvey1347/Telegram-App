import type { Prisma } from '@prisma/client';
import { normalizeTelegramPostMediaItems, type TelegramPublicationSlotOccurrence } from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import { MAX_AUTOPILOT_STOCK_TARGET } from './telegram-ai-posting-autopilot-policy';
import { draftDateWindow, fitsDateWindow, isHolidayWindow, slotLocalDay, type TelegramAiPostingDateWindow } from './telegram-ai-posting-date-window';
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
  /^(?:бажа(?:ю|ємо) (?:(?:вам|тобі) )?)?(?:(?:на )?добраніч|(?:тиху|спокійну|мирну|гарну|затишну|добру)(?: (?:вам|тобі))? ніч|(?:тихої|мирної|доброї|спокійної|гарної|затишної)(?: (?:вам|тобі))? ночі|(?:солодких|добрих|гарних|спокійних|приємних)(?: (?:вам|тобі))? снів)(?!\p{L})/u;

function normalizeGreeting(part: string) {
  return part.replace(/^[^\p{L}]+/u, '').replace(/\s+/gu, ' ').trim();
}

function hasNightWish(phrase: string) {
  const openingGreeting =
    /^(?:доброго|гарного|мирного|затишного|спокійного|чудового)(?: \p{L}+){0,3}? (?:ранку|дня|день|вечора|вечір)(?: (?:та|й|і))? /u;
  const clauses = [phrase, ...phrase.split(/[,;\/–—-]|\p{Extended_Pictographic}|\s(?:та|й|і)\s/u)];
  return clauses.some((clause) => {
    const words = clause.normalize('NFC').replace(/[^\p{L}]+/gu, ' ').trim();
    return nightWish.test(words.replace(openingGreeting, ''));
  });
}

function greetingDaypart(value: string): Daypart | undefined {
  // A quoted title is a mention, even if decorative emoji precede the quote.
  const greetings = value
    .replace(/«[^»]*»|“[^”]*”|„[^“”]*[“”]|"[^"]*"|‘[^’]*’/gu, ' згадка ')
    .toLowerCase()
    .split(/[!?.\n]+/u)
    .map(normalizeGreeting)
    .filter(Boolean);
  const greeting = greetings[0] ?? '';
  const evening = /вечір|вечора|вечору/u.test(greeting);
  if (greetings.some(hasNightWish)) return 'night';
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

function rubricDaypart(value: string): Daypart | undefined {
  return greetingDaypart(value) ??
    (/^ніч(?:ні|на)?(?: |$)/u.test(normalizeGreeting(value.toLowerCase())) ? 'night' : undefined);
}

export function postcardRecoveryPlan(
  configuration: Prisma.JsonValue | undefined,
  gaps: TelegramPublicationSlotOccurrence[],
) {
  const rubrics = jsonObject(configuration)?.rubrics;
  if (!Array.isArray(rubrics)) return [];
  const options = new Map<Daypart, { rubricIds: string[]; slots: string[] }>();
  for (const { scheduledAt } of gaps) {
    const daypart = postcardSlotDaypart(scheduledAt);
    if (!daypart) continue;
    const existing = options.get(daypart);
    if (existing) {
      existing.slots.push(scheduledAt);
      continue;
    }
    const rubricIds = rubrics.flatMap((item) => {
      const { id, name } = jsonObject(item) ?? {};
      return typeof id === 'string' &&
        typeof name === 'string' &&
        name !== HOLIDAY_POSTCARD_RUBRIC &&
        rubricDaypart(name) === daypart
        ? [id]
        : [];
    });
    if (rubricIds.length) options.set(daypart, { rubricIds, slots: [scheduledAt] });
  }
  const eligible = [...options.values()];
  let budget = MAX_RECOVERY_ATTEMPTS;
  // Gaps arrive in schedule order. Reserve one attempt for each later daypart.
  return eligible.map(({ rubricIds, slots }, index) => {
    const reserved = eligible.length - index - 1;
    const attempts = Math.min(slots.length, budget - reserved);
    budget -= attempts;
    return { rubricIds, count: attempts, slots: slots.slice(0, attempts) };
  });
}

export async function loadAutopilotPostcardStock(
  prisma: PrismaService,
  draftWhere: Prisma.TelegramManagedPostWhereInput,
  used: ReadonlySet<string>,
) {
  const rows = await prisma.telegramManagedPost.findMany({
    where: { ...draftWhere, id: { notIn: [...used] } },
    // Bound the lookback and keep newly generated stock visible behind legacy imports.
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: MAX_AUTOPILOT_STOCK_TARGET + 50,
    select: {
      id: true,
      text: true,
      imageUrls: true,
      mediaItems: true,
      aiPostingApprovedWithoutEdits: true,
      aiPostingGeneration: { select: { modelUsage: true } },
    },
  });
  const stock: Record<Daypart, { id: string; window?: TelegramAiPostingDateWindow }[]> = {
    morning: [],
    day: [],
    evening: [],
    night: [],
  };
  for (const draft of rows) {
    const usage = jsonObject(draft.aiPostingGeneration?.modelUsage);
    const window = draftDateWindow(usage);
    // Holiday cards have their own day and their own step.
    if (isHolidayWindow(window)) continue;
    const unedited = draft.aiPostingApprovedWithoutEdits !== false;
    const rubric = jsonObject(jsonObject(usage?.editorialMetadata)?.rubric)?.name;
    const media = normalizeTelegramPostMediaItems(draft.mediaItems, draft.imageUrls);
    const wishMatchesImage = media.some(({ kind, url }) =>
      kind === 'PHOTO' && url === usage?.cardWishImageUrl,
    );
    const wish = wishMatchesImage && typeof usage?.cardWish === 'string' ? usage.cardWish : '';
    const caption = telegramAiPostingVisibleText(draft.text ?? '');
    const letteringDaypart = greetingDaypart(wish) ??
      (wish.trim() && rubric === HOLIDAY_POSTCARD_RUBRIC ? 'day' : undefined);
    const captionDaypart = greetingDaypart(caption);
    const greeting =
      letteringDaypart === 'night' || captionDaypart === 'night'
        ? 'night'
        : (letteringDaypart ?? captionDaypart);
    const editorialDaypart =
      unedited && typeof rubric === 'string' ? rubricDaypart(rubric) : undefined;
    // A rubric alone cannot establish what existing media conveys; a wish lettered
    // on this very image, under an unchanged caption, proves it was generated for it.
    const generatedCard = Boolean(wish.trim()) && usage?.cardCaption === draft.text;
    const conflictingRubric =
      !letteringDaypart &&
      greeting &&
      editorialDaypart &&
      greeting !== editorialDaypart;
    if (conflictingRubric && greeting !== 'night') continue;
    const daypart = greeting ?? (media.length === 0 || generatedCard ? editorialDaypart : undefined);
    if (daypart) stock[daypart].push({ id: draft.id, window });
  }
  return (slot: TelegramPublicationSlotOccurrence) => {
    const daypart = postcardSlotDaypart(slot.scheduledAt);
    if (!daypart) return undefined;
    const day = slotLocalDay(slot.scheduledAt, 'Europe/Kyiv');
    const index = stock[daypart].findLastIndex(({ window }) => fitsDateWindow(window, day));
    return index < 0 ? undefined : stock[daypart].splice(index, 1)[0].id;
  };
}
