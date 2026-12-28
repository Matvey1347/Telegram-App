import type {
  AgentPlanDecision,
  AgentPlanItemView,
  AgentPlanProposal,
} from '@telegram-system/shared';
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

/** Which lines a decision can still change. */
export const DECIDABLE: Record<
  AgentPlanDecision,
  AgentPlanItemView['status'][]
> = {
  ACCEPT: ['PROPOSED'],
  REJECT: ['PROPOSED', 'ACCEPTED'],
  DONE: ['ACCEPTED'],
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

/** The chat names plan lines by short codes: a model copies «P2» better than an id. */
export const planCodes = (items: AgentPlanItemView[]) =>
  items.map(
    ({ status, title, reason }, index) =>
      // A finished line is only a reminder: its reason would cost words in every answer.
      `P${index + 1} [${STATUS[status]}] ${title}${status === 'PROPOSED' || status === 'ACCEPTED' ? `. ${reason}` : ''}`,
  );

/** A model's wish about the plan, checked against the real lines. It only becomes a button. */
export function planProposal(
  data: Record<string, unknown>,
  items: AgentPlanItemView[],
): AgentPlanProposal | null {
  const text = (value: unknown, max: number) =>
    typeof value === 'string' ? value.trim().slice(0, max) : '';
  if (data.type === 'PLAN_ADD') {
    const title = text(data.title, 300);
    const reason = text(data.reason, 1000);
    return title ? { type: 'PLAN_ADD', title, reason } : null;
  }
  const decision = (['ACCEPT', 'REJECT', 'DONE'] as const).find(
    (item) => data.type === `PLAN_${item}`,
  );
  const item = items.find((_, index) => data.item === `P${index + 1}`);
  if (!decision || !item || !DECIDABLE[decision].includes(item.status))
    return null;
  return {
    type: `PLAN_${decision}`,
    itemId: item.id,
    title: item.title,
    starts: decision === 'ACCEPT' && item.command !== null,
  };
}
