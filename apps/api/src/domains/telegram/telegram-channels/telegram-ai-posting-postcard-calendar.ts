export const HOLIDAY_POSTCARD_RUBRIC = 'Святкові листівки';

const fixedOccasions: ReadonlyArray<readonly [number, number, string]> = [
  [1, 1, 'Новий рік'],
  [1, 6, 'Водохреще'],
  [1, 22, 'День Соборності України'],
  [2, 2, 'Стрітення Господнє'],
  [2, 14, 'День святого Валентина'],
  [3, 8, 'Міжнародний жіночий день'],
  [3, 25, 'Благовіщення'],
  [5, 1, 'День праці'],
  [5, 8, 'День пам’яті та перемоги над нацизмом (стримане вшанування)'],
  [6, 28, 'День Конституції України'],
  [7, 15, 'День Української Державності'],
  [8, 6, 'Преображення Господнє'],
  [8, 15, 'Успіння Пресвятої Богородиці'],
  [8, 23, 'День Державного Прапора України'],
  [8, 24, 'День Незалежності України'],
  [9, 8, 'Різдво Пресвятої Богородиці'],
  [9, 14, 'Воздвиження Хреста Господнього'],
  [10, 1, 'День захисників і захисниць України та Покрова'],
  [11, 21, 'День Гідності та Свободи (стримане вшанування)'],
  [12, 6, 'День святого Миколая'],
  [12, 24, 'Різдвяний святвечір'],
  [12, 25, 'Різдво Христове'],
];

const dayMs = 86_400_000;
const isoDate = (date: Date) => date.toISOString().slice(0, 10);

function easternEaster(year: number) {
  // Julian computus, converted to the Gregorian civil date.
  const lunar = (19 * (year % 19) + 15) % 30;
  const weekday = (2 * (year % 4) + 4 * (year % 7) - lunar + 34) % 7;
  const total = lunar + weekday + 114;
  const offset = Math.floor(year / 100) - Math.floor(year / 400) - 2;
  return Date.UTC(year, Math.floor(total / 31) - 1, total % 31 + 1 + offset);
}

function occasions(year: number) {
  const easter = easternEaster(year);
  const may = new Date(Date.UTC(year, 4, 1));
  const mothersDay = 8 + ((7 - may.getUTCDay()) % 7);
  const thirdThursday = 15 + ((11 - may.getUTCDay()) % 7);
  return [
    ...fixedOccasions,
    [5, mothersDay, 'День матері'] as const,
    [5, thirdThursday, 'День вишиванки'] as const,
  ].map(([month, day, name]) => ({ date: isoDate(new Date(Date.UTC(year, month - 1, day))), name }))
    .concat([
      { date: isoDate(new Date(easter - 7 * dayMs)), name: 'Вербна неділя' },
      { date: isoDate(new Date(easter)), name: 'Великдень' },
      { date: isoDate(new Date(easter + 39 * dayMs)), name: 'Вознесіння Господнє' },
      { date: isoDate(new Date(easter + 49 * dayMs)), name: 'Трійця' },
    ]);
}

export function upcomingPostcardOccasions(from: Date, timezone = 'Europe/Kyiv', days = 45) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(from);
  const part = (type: string) => Number(parts.find((entry) => entry.type === type)?.value);
  const year = part('year');
  const start = Date.UTC(year, part('month') - 1, part('day'));
  const lower = isoDate(new Date(start));
  const upper = isoDate(new Date(start + days * dayMs));
  // A horizon of 400 days may end two calendar years ahead.
  return [...occasions(year), ...occasions(year + 1), ...occasions(year + 2)]
    .filter(({ date }) => date >= lower && date <= upper)
    .sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Which holidays the autopilot greets readers on, by the kind of channel (owner, 01.01.2027).
 * Edit the lists here. When two fall on one day, the one higher in the list gets the only post.
 */
const holidayGreetings = {
  business: [
    'Новий рік',
    'Великдень',
    'Різдво Христове',
    'День Незалежності України',
    'День захисників і захисниць України та Покрова',
  ],
  general: ['День святого Миколая', 'День святого Валентина', 'День вишиванки'],
  women: ['Міжнародний жіночий день', 'День матері'],
};
const general = [...holidayGreetings.business, ...holidayGreetings.general];
const women = [...general, ...holidayGreetings.women];

/** A channel that is not listed gets no automatic holiday posts. */
const holidayChannels = new Map<string, string[]>([
  ['cmtzk1agp000k12rihbrl3d48', women], // Жіноча сила
  ['cmwnmux8v021c0co86m7k8fvt', women], // Жіночі Хитрощі
  ['cmt0ev41y9z8z0lnvt3sleqsa', women], // Улюблені листівки
  ['cmtwwtdl40ah10kl9smkogmrz', women], // Листівки Привітання щодня
  ['cmwb7qda000020cpezyc5sxym', general], // Прийом дня
  ['cmrz8q0uo0004r3rifn43bhb3', general], // Ментор
  ['cmt0fwgs4a0vj0lnve39splof', general], // Фрейдзона
  ['cmt0fz9g1a1780lnvi9uax4gu', holidayGreetings.business], // ДЕ гроші?
  ['cmrf6qlrb000g2igcrc7pkabz', holidayGreetings.business], // Бізнес-патерни
]);

/** The holidays a channel greets on after today and before the day `through` falls on: one a day. */
export function channelHolidays(channelId: string, from: Date, through: Date, timezone: string) {
  const greeted = holidayChannels.get(channelId);
  if (!greeted) return [];
  const days = Math.ceil((+through - +from) / dayMs);
  const [today, end] = [from, through].map((at) => at.toLocaleDateString('sv-SE', { timeZone: timezone }));
  const main = new Map<string, { date: string; occasion: string }>();
  for (const occasion of greeted)
    for (const { date, name } of upcomingPostcardOccasions(from, timezone, days))
      if (name === occasion && date > today && date < end && !main.has(date))
        main.set(date, { date, occasion });
  return [...main.values()].sort((a, b) => a.date.localeCompare(b.date));
}
