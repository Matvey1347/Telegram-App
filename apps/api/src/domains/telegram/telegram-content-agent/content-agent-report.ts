import type { AgentReport } from '@telegram-system/shared';
import type { AudienceFlow } from './content-agent-data.service';
import type { PeriodStats, TestVerdict } from './content-agent-metrics';
import type { CommentTheme, Decision } from './content-agent-prompts';

export type FinishedTest = {
  title: string;
  verdict: TestVerdict;
  /** People changed the rubric meanwhile, so it stays whatever the numbers say. */
  edited?: boolean;
};
export type ReportInput = {
  current: PeriodStats;
  previous: PeriodStats;
  audience: { current: AudienceFlow; previous: AudienceFlow };
  comments: { count: number; failed: boolean; themes: CommentTheme[] };
  observations: Decision['observations'];
  tests: FinishedTest[];
  changes: { title: string; reason: string; evidence: string[] }[];
  rejected: { name: string; reason: string }[];
  dryRun: boolean;
};

const number = (value: number) =>
  value.toLocaleString('ru-RU', { maximumFractionDigits: value < 10 ? 1 : 0 });
const score = (value: number | null) =>
  value === null ? 'нет' : value.toFixed(2).replace('.', ',');

function compared(
  label: string,
  current: number | null,
  previous: number | null,
) {
  if (current === null) return `${label}: нет данных`;
  if (!previous) return `${label}: ${number(current)}`;
  const change = Math.round((current / previous - 1) * 100);
  const sign = change > 0 ? `+${change}` : String(change).replace('-', '−');
  return `${label}: ${number(current)} (было ${number(previous)}, ${change ? `${sign}%` : 'без изменений'})`;
}

export function trend(current: number | null, previous: number | null) {
  if (current === null || !previous) return null;
  return current / previous - 1;
}

export function testLine({ title, verdict, edited }: FinishedTest) {
  const result = `${verdict.posts} пост., оценка ${score(verdict.score)} (обычный пост = 1)`;
  if (edited && verdict.decision === 'REVERT')
    return `${title}: не сработала (${verdict.posts} пост.), но вы изменили рубрику сами, поэтому оставляю её как есть`;
  if (verdict.decision === 'KEEP') return `${title}: оставляю, ${result}`;
  if (verdict.decision === 'EXTEND')
    return `${title}: продолжаю проверку, ${result}`;
  return `${title}: убираю, ${verdict.posts ? result : 'за шесть недель не вышло ни одного поста'}`;
}

export function contentAgentReport(input: ReportInput): AgentReport {
  const { current, previous, audience, comments } = input;
  const views = trend(current.medianViews, previous.medianViews);
  const direction =
    views === null
      ? 'Постов для сравнения с прошлым месяцем пока мало.'
      : views <= -0.1
        ? `Канал просел: обычный пост собирает на ${Math.round(-views * 100)}% меньше просмотров, чем месяц назад.`
        : views >= 0.1
          ? `Канал растёт: обычный пост собирает на ${Math.round(views * 100)}% больше просмотров, чем месяц назад.`
          : 'Просмотры держатся на уровне прошлого месяца.';
  const net = audience.current
    ? audience.current.joined - audience.current.left
    : null;
  const people =
    net === null
      ? ''
      : net < 0
        ? ` Подписчиков стало меньше на ${number(-net)}.`
        : ` Подписчиков прибавилось: ${number(net)}.`;
  const would = input.dryRun;
  const action = input.changes.length
    ? `${would ? 'Предлагаю' : 'Запустил'} проверок: ${input.changes.length}.`
    : 'Новых изменений нет.';
  const flow = (label: string, key: 'joined' | 'left') =>
    audience.current
      ? [
          // People come in waves from advertising, so a percentage would only confuse.
          `${label}: ${number(audience.current[key])}${audience.previous ? ` (было ${number(audience.previous[key])})` : ''}`,
        ]
      : [];
  const sections = [
    {
      title: 'Цифры за 28 дней',
      items: [
        `Своих постов: ${current.posts}`,
        compared(
          'Просмотры обычного поста',
          current.medianViews,
          previous.medianViews,
        ),
        compared(
          'Реакции на 1000 просмотров',
          current.reactionsPer1k,
          previous.reactionsPer1k,
        ),
        compared(
          'Пересылки на 1000 просмотров',
          current.forwardsPer1k,
          previous.forwardsPer1k,
        ),
        ...flow('Подписались', 'joined'),
        ...flow('Отписались', 'left'),
      ],
    },
    { title: 'Итоги проверок', items: input.tests.map(testLine) },
    {
      title: would ? 'Что бы изменил' : 'Что изменил',
      items: input.changes.map(
        ({ title, reason, evidence }) =>
          `${title}. ${reason}${evidence.length ? ` Основание: ${evidence.join('; ')}.` : ''}`,
      ),
    },
    {
      title: 'Что пишут люди',
      items: comments.failed
        ? ['Комментарии в этот раз прочитать не удалось.']
        : comments.count
          ? [
              `Прочитано комментариев: ${comments.count}`,
              ...comments.themes.map(
                ({ theme, need }) => `${theme}${need ? `: ${need}` : ''}`,
              ),
            ]
          : ['Комментариев за месяц не было.'],
    },
    { title: 'Что ценит аудитория', items: input.observations },
    {
      title: 'Идеи, которые отклонил',
      items: input.rejected.map(({ name, reason }) => `${name}: ${reason}`),
    },
    ...(input.changes.length && !would
      ? [
          {
            title: 'Когда ждать итог',
            items: [
              'Новая рубрика сначала попадает в черновики, поэтому первые посты могут выйти через одну-две недели. Итог подвожу, когда выйдет четыре поста.',
            ],
          },
        ]
      : []),
  ];
  return {
    summary: `${direction}${people} ${action}`,
    sections: sections.filter(({ items }) => items.length),
  };
}
