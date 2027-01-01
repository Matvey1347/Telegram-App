import type { AgentRunResult } from '../agents/agent-registry';
import type { PlanDraft } from '../agents/agent-plan.service';
import { type AdMove, adMoves, type ChannelAdLoad } from './sales-agent-load';

export const LOAD_DAYS = 14;
export const HISTORY_DAYS = 90;
/** A longer list is not read; the rest comes as soon as the owner has answered these. */
const MAX_DRAFTS = 15;

/** A deal with no recorded payment whose ad is close or already out. */
export type UnpaidDeal = {
  client: string;
  amounts: { amount: number; currency: string }[];
  /** The first ad of the deal. */
  at: Date;
};
/** Clients of the last months, the latest first. */
export type ChannelHistory = {
  channelId: string;
  ads: number;
  clients: { name: string; at: Date }[];
};
export type SalesSnapshot = {
  now: Date;
  timezone: string;
  loads: ChannelAdLoad[];
  unpaid: UnpaidDeal[];
  history: ChannelHistory[];
};

const name = (value: string) => `«${value.trim().slice(0, 80)}»`;
const money = ({ amounts }: UnpaidDeal) =>
  amounts
    .map(
      ({ amount, currency }) =>
        `${amount.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ${currency}`,
    )
    .join(' + ');

function dates(timezone: string) {
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('ru-RU', { timeZone: timezone, ...options });
  const day = format({ day: 'numeric', month: 'long' });
  const time = format({ hour: '2-digit', minute: '2-digit' });
  const key = new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
  });
  return {
    day: (at: Date) => day.format(at),
    time: (at: Date) => time.format(at),
    key: (value: string) => key.format(new Date(`${value}T12:00:00.000Z`)),
  };
}

/**
 * What to do with deals. Every line is advice: a person writes to the client and
 * changes the deal, so no line has a command. A decided line must leave before the
 * list is cut, or old decisions would take the places of new advice.
 */
export function salesDrafts(
  data: SalesSnapshot,
  decided: (title: string) => boolean = () => false,
): PlanDraft[] {
  const { now, loads, unpaid, history } = data;
  const text = dates(data.timezone);
  const draft = (title: string, reason: string, evidence: string[]) => ({
    kind: 'DECISION' as const,
    title,
    reason,
    evidence,
    command: null,
  });
  const payments = unpaid.map((deal) =>
    draft(
      // Two deals of one client may fall on one day, the sum tells them apart.
      `Уточнить оплату ${money(deal)} у ${name(deal.client)} за рекламу ${text.day(deal.at)}`,
      `${deal.at > now ? 'Реклама выходит' : 'Реклама вышла'} ${text.day(deal.at)}, а оплата в сделке не записана.`,
      [`Сумма сделки: ${money(deal)}`],
    ),
  );
  const moves = loads
    .flatMap((load) => adMoves(load, now))
    .map(({ load: { channel }, placement, from, count, to }: AdMove) =>
      draft(
        `Перенести рекламу ${name(placement.client)} с ${text.key(from)}, ${text.time(placement.scheduledAt)} в канале ${name(channel.title)}`,
        to
          ? `В этот день канал перегружен. Ближайший день с местом: ${text.key(to)}. Сначала договоритесь с клиентом.`
          : `В этот день канал перегружен, а на ${LOAD_DAYS} дней вперёд места нет. Предложите клиенту более позднюю дату.`,
        [
          `Реклам ${text.key(from)}: ${count}, норма в день: ${channel.maxAdsPerDay}`,
        ],
      ),
    );
  const empty = loads.flatMap(({ channel, total }) => {
    const past = history.find(({ channelId }) => channelId === channel.id);
    if (total || !past || !channel.maxAdsPerDay) return [];
    return [
      draft(
        `Предложить прежним клиентам рекламу в канале ${name(channel.title)}`,
        `На ${LOAD_DAYS} дней вперёд в канале нет ни одной рекламы, хотя раньше её покупали.`,
        [
          `Реклам за ${HISTORY_DAYS} дней: ${past.ads}`,
          ...past.clients
            .slice(0, 3)
            .map((client) => `${name(client.name)}, ${text.day(client.at)}`),
        ],
      ),
    ];
  });
  return [...payments, ...moves, ...empty]
    .filter(
      ({ title }, index, all) =>
        !decided(title) &&
        all.findIndex((other) => other.title === title) === index,
    )
    .slice(0, MAX_DRAFTS);
}

/** `drafts` are the lines the owner has not decided about yet. */
export function salesReport(
  { loads, timezone }: SalesSnapshot,
  drafts: PlanDraft[],
  quiet: boolean,
): AgentRunResult {
  const text = dates(timezone);
  const busy = loads.filter(({ total }) => total);
  const crowded = loads.filter(({ overloaded }) => overloaded.length);
  const total = busy.reduce((sum, load) => sum + load.total, 0);
  const summary = [
    `Реклам на ${LOAD_DAYS} дней: ${total}, каналов с рекламой: ${busy.length} из ${loads.length}.`,
    crowded.length
      ? `Перегружены: ${crowded.map(({ channel }) => name(channel.title)).join(', ')}.`
      : 'Перегруженных каналов нет.',
    drafts.length ? `Предложений: ${drafts.length}.` : 'Предложений нет.',
  ].join(' ');
  return {
    title: `Реклама на ${LOAD_DAYS} дней`,
    quiet,
    report: {
      summary,
      sections: [
        ...(busy.length
          ? [
              {
                title: 'Загрузка каналов',
                items: busy.map(({ channel, total: ads, days, overloaded }) =>
                  [
                    `${name(channel.title)}: реклам ${ads}, норма в день ${channel.maxAdsPerDay}`,
                    ...overloaded.map(
                      (day) =>
                        `${text.key(day)} стоит ${days.get(day)!.length}`,
                    ),
                  ].join(', '),
                ),
              },
            ]
          : []),
        ...(drafts.length
          ? [{ title: 'Предложения', items: drafts.map(({ title }) => title) }]
          : []),
      ],
    },
  };
}
