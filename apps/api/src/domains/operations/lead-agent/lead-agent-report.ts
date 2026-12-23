import type { AgentReport } from '@telegram-system/shared';
import type { LeadAlarm } from './lead-agent-alarms';
import type { LeadFact } from './lead-agent-facts';
import type { LeadAdvice } from './lead-agent-prompts';

const DECISIONS = 'Что предлагаю решить';
const THEORIES = 'Теории для проверки';
const stop = (text: string) => (/[.!?…]$/.test(text) ? text : `${text}.`);
const facts = (list: string[]) =>
  list.length ? ` Цифры: ${list.join('; ')}.` : '';

export function leadReport(input: {
  kind: 'WEEKLY' | 'ALARM';
  alarms: LeadAlarm[];
  advice: LeadAdvice;
  facts: LeadFact[];
  started: string[];
  dryRun: boolean;
}): AgentReport {
  const { advice } = input;
  const groups = [...new Set(input.facts.map(({ group }) => group))];
  const headline = input.alarms.length
    ? `Требует внимания: ${input.alarms.length}.`
    : 'Тревог нет.';
  const sections = [
    { title: 'Тревоги', items: input.alarms.map(({ text }) => text) },
    {
      title: 'Выводы',
      items: advice.conclusions.map(
        (row) => `${stop(row.text)}${facts(row.facts)}`,
      ),
    },
    {
      title: DECISIONS,
      items: advice.decisions.map(
        (row) => `${stop(row.what)} ${stop(row.why)}`,
      ),
    },
    {
      title: THEORIES,
      items: advice.theories.map(
        (row) =>
          `${stop(row.theory)} Как проверить: ${stop(row.how)}${row.success ? ` Сработало, если: ${stop(row.success)}` : ''}`,
      ),
    },
    {
      title: input.dryRun ? 'Что бы запустил сам' : 'Что уже запустил сам',
      items: input.started,
    },
    // An alarm is short: the full numbers come with the weekly report.
    ...(input.kind === 'WEEKLY'
      ? groups.map((title) => ({
          title,
          items: input.facts
            .filter(({ group }) => group === title)
            .map(({ text }) => text),
        }))
      : []),
  ];
  return {
    kind: input.kind,
    signals: input.alarms.map(({ key }) => key),
    summary: [headline, advice.summary].filter(Boolean).join(' '),
    sections: sections.filter(({ items }) => items.length),
  };
}

/** What earlier reports have already suggested. */
export const earlierIdeas = (reports: (AgentReport | null)[]) =>
  reports.flatMap((report) =>
    (report?.sections ?? [])
      .filter(({ title }) => title === DECISIONS || title === THEORIES)
      .flatMap(({ items }) => items.map((item) => item.slice(0, 200))),
  );
