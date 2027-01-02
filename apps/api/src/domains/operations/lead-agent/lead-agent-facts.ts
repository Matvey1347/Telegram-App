import { compared, reportNumber } from '../agents/agent-report-format';
import type {
  AudienceChange,
  LeadSnapshot,
  MoneyPeriod,
} from './lead-agent-snapshot';

export type LeadFact = { code: string; group: string; text: string };

const SOURCES: Record<string, string> = {
  AD_CAMPAIGNS: 'Реклама',
  FOLDERS: 'Папки',
  MUTUAL_PROMOTION: 'Взаимный пиар',
};
const AI_CATEGORIES: Record<string, string> = {
  AI_POSTING: 'публикации',
  AGENT_CONTENT: 'агент публикаций',
  AGENT_LEAD: 'главный агент',
  AGENT_CLIENT_SEARCH: 'поиск клиентов',
};
const signed = (value: number) =>
  `${value > 0 ? '+' : value < 0 ? '−' : ''}${reportNumber(Math.abs(value))}`;
const net = (change: AudienceChange | null) =>
  change ? change.closing - change.opening : null;
const usd = (value: number) => `$${value.toFixed(2).replace('.', ',')}`;

const source = ({ traffic }: MoneyPeriod, kind: string) =>
  traffic.find((item) => item.kind === kind) ?? {
    requests: null,
    joined: null,
    costPerRequest: null,
  };

/** Every number the report and the chat may use, as ready sentences with codes. */
export function leadFacts(data: LeadSnapshot): LeadFact[] {
  const facts: LeadFact[] = [];
  const add = (group: string, prefix: string, texts: string[]) =>
    texts.forEach((text, index) =>
      facts.push({ code: `${prefix}${index + 1}`, group, text }),
    );
  const { current, previous, balance } = data.money;
  const money = (
    label: string,
    pick: (period: typeof current) => number | null,
  ) => compared(`${label}, ${data.currency}`, pick(current), pick(previous));
  add('Деньги за 28 дней', 'M', [
    `Прибыль, ${data.currency}: ${signed(current.profit)} (было ${signed(previous.profit)})`,
    money('Доход', (period) => period.income),
    money('Доход от рекламы', (period) => period.adRevenue),
    money('Расходы', (period) => period.expenses),
    `На счетах, ${data.currency}: ${reportNumber(balance)}`,
  ]);
  add('Закупка рекламы за 28 дней', 'A', [
    money('Потрачено на рекламу', (period) => period.adSpend),
    ...Object.entries(SOURCES).flatMap(([kind, name]) => {
      const now = source(current, kind);
      const before = source(previous, kind);
      if (!now.requests && !now.joined) return [];
      return [
        `${name}: ${[
          compared('заявок', now.requests, before.requests),
          compared('вступили', now.joined, before.joined),
          ...(now.costPerRequest === null
            ? []
            : [
                compared(
                  `цена заявки, ${data.currency}`,
                  now.costPerRequest,
                  before.costPerRequest,
                ),
              ]),
        ].join('; ')}`,
      ];
    }),
  ]);
  add(
    'Каналы за 28 дней',
    'K',
    data.channels
      .filter(({ posts, month }) => posts || month)
      .map((channel) => {
        const change = net(channel.month);
        const before = net(channel.previousMonth);
        const revenue = current.revenueByChannel[channel.id] ?? 0;
        return [
          `${channel.title}: ${compared('просмотры обычного поста за первые двое суток', channel.views, channel.previousViews)}`,
          channel.month && change !== null
            ? `подписчиков ${reportNumber(channel.month.closing)} (${signed(change)} за период${before === null ? '' : `, до этого ${signed(before)}`})`
            : 'подписчики: нет данных',
          `постов ${channel.posts}`,
          `доход от рекламы ${reportNumber(revenue)} ${data.currency}`,
          channel.autopilot ? 'автопилот включён' : 'без автопилота',
        ].join('; ');
      }),
  );
  const { clients } = data;
  add('Клиенты и продажи', 'S', [
    ...(current.sales === null
      ? []
      : [compared('Продаж рекламы за 28 дней', current.sales, previous.sales)]),
    compared(
      'Новых контактов за 28 дней',
      clients.newContacts,
      clients.previousNewContacts,
    ),
    `Ждут ответа больше суток (писали за последние 28 дней): ${clients.waiting}`,
    `Просроченных задач по клиентам: ${clients.overdueTasks}`,
    `Рекламных выходов на ближайшие 14 дней: ${clients.plannedPlacements}`,
  ]);
  const { ai } = data;
  add('Расходы на AI', 'I', [
    `С начала месяца: ${usd(ai.spent)}${ai.budget ? ` из ${usd(ai.budget)}` : ''}, весь прошлый месяц ${usd(ai.previousSpent)}`,
    ...(ai.top.length
      ? [
          `Больше всего: ${ai.top
            .map(
              ({ category, cost }) =>
                `${AI_CATEGORIES[category] ?? category.toLowerCase().replaceAll('_', ' ')} ${usd(cost)}`,
            )
            .join(', ')}`,
        ]
      : []),
  ]);
  add(
    'Агенты',
    'G',
    data.agents.map((agent) =>
      [
        `${agent.name}: ${agent.enabled ? 'включён' : 'выключен'}`,
        agent.lastRun
          ? `последний запуск ${agent.lastRun.at.toISOString().slice(0, 10)}${agent.failed ? ' не получился' : ''}. ${agent.lastRun.summary}`
          : 'ещё не запускался',
        `за 28 дней проверяется ${agent.testing}, оставлено ${agent.kept}, откачено ${agent.reverted}`,
      ].join('; '),
    ),
  );
  add(
    'Теории, которые уже проверяются',
    'T',
    data.theories.map(({ title, since }) => `${title} (с ${since})`),
  );
  return facts;
}

const NUMBER = /(\d+(?:[.,]\d+)?)(\s*(?:%|процент))?/gi;
const LIST_MARK = /^\s*\d+[.)]\s/gm;
/** «7 дней», «3–5 дней», «7-дневный»: how long a plan takes, not a result. */
const DURATION =
  /^\s*[-–—]?\s*(?:\d+\s*)?(?:дн|ден|сут|недел|месяц|час|минут)/i;
const LONGEST = 31;

/**
 * Numbers in a text that none of the sources contains. Even «9 клиентов» is a
 * claim about the business; only the length of a plan may be the model's own.
 */
export function unknownNumbers(text: string, sources: string[]) {
  const numbers = (value: string) => {
    const joined = value
      .replace(LIST_MARK, '')
      .replace(/(\d)[\s\u00a0\u202f](?=\d{3}(?!\d))/g, '$1');
    return [...joined.matchAll(NUMBER)].map((match) => ({
      value: Number(match[1].replace(',', '.')),
      percent: Boolean(match[2]),
      duration: DURATION.test(joined.slice(match.index + match[0].length)),
    }));
  };
  const all = sources.flatMap(numbers);
  const known = new Set(all.map(({ value }) => value));
  const percents = new Set(
    all.filter(({ percent }) => percent).map(({ value }) => value),
  );
  return numbers(text)
    .filter(({ value, percent, duration }) => {
      if (percent) return !percents.has(value);
      return !known.has(value) && !(duration && value <= LONGEST);
    })
    .map(({ value }) => value);
}
