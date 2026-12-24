import type { AgentPlanItemView } from '@telegram-system/shared';
import type { LeadAlarm } from './lead-agent-alarms';
import type { LeadAdvice } from './lead-agent-prompts';

export type PlanDraft = Pick<
  AgentPlanItemView,
  'kind' | 'title' | 'reason' | 'evidence' | 'command'
>;
/** An agent the owner may send to a channel in trouble. */
export type PlanOffer = {
  command: NonNullable<AgentPlanItemView['command']>;
  alarms: LeadAlarm[];
};

const STATUS = {
  PROPOSED: 'ещё не решено',
  ACCEPTED: 'принято',
  REJECTED: 'отклонено',
  DONE: 'сделано',
};

/** For a quarter a decision is remembered and not questioned again. */
export const DECISION_MEMORY_MS = 90 * 86_400_000;

export const offerText = ({ command }: PlanOffer) =>
  `${command.agentName}: разобраться с каналом «${command.subjectTitle}»`;

/** Offers with a button go first: they answer an alarm. */
export function planDrafts(
  advice: LeadAdvice,
  offers: PlanOffer[],
): PlanDraft[] {
  return [
    ...offers.map((offer) => ({
      kind: 'DECISION' as const,
      title: offerText(offer).slice(0, 300),
      reason:
        'Агент посмотрит цифры и комментарии канала и поправит рубрики. Каждое изменение можно откатить.',
      evidence: offer.alarms.map(({ text }) => text),
      command: offer.command,
    })),
    ...advice.decisions.map(({ what, why, facts }) => ({
      kind: 'DECISION' as const,
      title: what,
      reason: why,
      evidence: facts,
      command: null,
    })),
    ...advice.theories.map(({ theory, how, success, facts }) => ({
      kind: 'THEORY' as const,
      title: theory,
      reason: `Как проверить: ${how}${success ? `\nСработало, если: ${success}` : ''}`,
      evidence: facts,
      command: null,
    })),
  ];
}

export const planLines = (items: AgentPlanItemView[]) =>
  items.map(({ status, title }) => `[${STATUS[status]}] ${title}`);
