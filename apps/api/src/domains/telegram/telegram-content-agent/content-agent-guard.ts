import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import type { AgentRubric } from './content-agent-metrics';

/** What a post is made of. The names are for people, the keys for the model. */
export const FORMATS = {
  quote: 'цитата',
  greeting: 'поздравление или открытка',
  question: 'вопрос или голосование',
  tip: 'совет или приём',
  list: 'список или чек-лист',
  story: 'история или ситуация',
  explanation: 'объяснение',
  case: 'разбор примера',
  news: 'новость или факт',
  other: 'другое',
} as const;
export type Format = keyof typeof FORMATS;

export type RubricProposal = {
  kind: 'ADD_RUBRIC' | 'EDIT_RUBRIC';
  /** The rubric being edited. */
  rubricId: string | null;
  name: string;
  emoji: string;
  goal: string;
  description: string;
  sphereId: string | null;
  lengthIds: string[];
  format: Format;
  hypothesis: string;
  evidence: string[];
};

/** Ukrainian and Russian are easy to mix up for the model and never for a reader. */
export function writtenIn(language: string, text: string) {
  const ukrainian = /[іїєґ]/i.test(text);
  const russian = /[ыэъё]/i.test(text);
  if (language === 'uk') return ukrainian && !russian;
  if (language === 'ru') return russian && !ukrainian;
  return true;
}

export const MAX_CHANGES_PER_CYCLE = 2;
/** At most a fifth of the rubrics is under test, and never more than four. */
export const testLimit = (rubrics: number) =>
  Math.min(4, Math.max(1, Math.floor(rubrics * 0.2)));

const words = (value: string) =>
  new Set(
    value
      .toLocaleLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length > 2),
  );
function sameName(left: string, right: string) {
  const [a, b] = [words(left), words(right)];
  const common = [...a].filter((word) => b.has(word)).length;
  return (
    left.trim().toLocaleLowerCase() === right.trim().toLocaleLowerCase() ||
    (common > 0 && common / Math.max(a.size, b.size) > 0.6)
  );
}

/**
 * A format may grow to a third of the rubrics and no further. The exception is a channel
 * that is made of one format, like greeting cards: there it is the idea of the channel.
 */
export const formatLimit = (rubrics: number) =>
  Math.max(1, Math.floor(rubrics / 3));
export function formatAllowed(current: Format[], next: Format) {
  const before = current.filter((format) => format === next).length;
  const total = current.length + 1;
  const natural = current.length > 0 && before / current.length >= 0.7;
  return natural || before + 1 <= formatLimit(total);
}

/** The model proposes, this code decides. Returns what may be applied and why the rest may not. */
export function admitProposals(input: {
  proposals: RubricProposal[];
  rubrics: AgentRubric[];
  formats: ReadonlyMap<string, Format>;
  language: string;
  sphereIds: string[];
  lengthIds: string[];
  /** Rubrics with a test that has not ended yet. */
  testing: ReadonlySet<string>;
  /** Rubrics people have worked on after the agent: it never edits them again. */
  handsOff?: ReadonlySet<string>;
  /** Names of rubrics the agent has already tried and removed. */
  failedNames: string[];
}) {
  const accepted: RubricProposal[] = [];
  const rejected: { name: string; reason: string }[] = [];
  const formats = input.rubrics.map(
    ({ id }) => input.formats.get(id) ?? 'other',
  );
  const free = Math.max(
    0,
    testLimit(input.rubrics.length) - input.testing.size,
  );
  for (const proposal of input.proposals) {
    const reason = refusal(proposal);
    if (reason) rejected.push({ name: proposal.name, reason });
    else {
      accepted.push(proposal);
      if (proposal.kind === 'ADD_RUBRIC') formats.push(proposal.format);
    }
  }
  return { accepted, rejected };

  function refusal(proposal: RubricProposal) {
    if (!proposal.name || !proposal.description || !proposal.goal)
      return 'описание неполное';
    if (
      !writtenIn(
        input.language,
        `${proposal.name} ${proposal.goal} ${proposal.description}`,
      )
    )
      return 'написана не на языке канала';
    if (!proposal.evidence.length) return 'нет опоры на данные канала';
    if (accepted.length >= Math.min(MAX_CHANGES_PER_CYCLE, free))
      return 'уже идёт достаточно проверок';
    if (proposal.sphereId && !input.sphereIds.includes(proposal.sphereId))
      return 'неизвестная сфера';
    if (proposal.lengthIds.some((id) => !input.lengthIds.includes(id)))
      return 'неизвестная длина';
    if (proposal.kind === 'EDIT_RUBRIC') {
      if (!input.rubrics.some(({ id }) => id === proposal.rubricId))
        return 'рубрики нет';
      if (input.testing.has(proposal.rubricId!))
        return 'рубрика уже на проверке';
      if (input.handsOff?.has(proposal.rubricId!))
        return 'эту рубрику вы изменили сами';
      if (accepted.some(({ kind }) => kind === 'EDIT_RUBRIC'))
        return 'за раз правится только одна рубрика';
      return null;
    }
    if (
      [...input.rubrics, ...accepted].some(({ name }) =>
        sameName(name, proposal.name),
      )
    )
      return 'похожая рубрика уже есть';
    if (input.failedNames.some((name) => sameName(name, proposal.name)))
      return 'такая рубрика уже не сработала';
    if (!formatAllowed(formats, proposal.format))
      return `слишком много одного формата (${FORMATS[proposal.format]})`;
    return null;
  }
}

export type RubricChange = {
  kind: RubricProposal['kind'];
  before: AgentRubric | null;
  after: AgentRubric;
};

type Configuration = Record<string, unknown>;
const rubricsOf = (configuration: Configuration) =>
  (Array.isArray(configuration.rubrics)
    ? configuration.rubrics
    : []) as (AgentRubric & Record<string, unknown>)[];

export function applyProposal(
  configuration: Configuration,
  proposal: RubricProposal,
): { configuration: Configuration; change: RubricChange } {
  const rubrics = rubricsOf(configuration);
  const text = {
    goal: proposal.goal.slice(0, 1000),
    description: proposal.description.slice(0, 2000),
  };
  if (proposal.kind === 'EDIT_RUBRIC') {
    const before = rubrics.find(({ id }) => id === proposal.rubricId);
    if (!before) throw new Error('CONTENT_AGENT_RUBRIC_MISSING');
    const after = { ...before, ...text };
    return {
      configuration: {
        ...configuration,
        rubrics: rubrics.map((rubric) => (rubric === before ? after : rubric)),
      },
      change: { kind: proposal.kind, before, after },
    };
  }
  const after = {
    id: `agent-${randomUUID()}`,
    name: proposal.name.slice(0, 120),
    emoji: proposal.emoji || '📝',
    emojiIconId: null,
    sphereId: proposal.sphereId,
    lengthIds: proposal.lengthIds,
    ...text,
  };
  return {
    configuration: { ...configuration, rubrics: [...rubrics, after] },
    change: { kind: proposal.kind, before: null, after },
  };
}

/** The rubric is no longer what the agent left: somebody has worked on it since. */
export function changedSince(
  configuration: Configuration,
  after: AgentRubric,
): boolean {
  const today = rubricsOf(configuration).find(({ id }) => id === after.id);
  const fields = (rubric: AgentRubric & { emojiIconId?: unknown }) => [
    rubric.name,
    rubric.emoji ?? '',
    rubric.emojiIconId ?? null,
    rubric.goal ?? '',
    rubric.description ?? '',
    rubric.sphereId || null,
    [...(rubric.lengthIds ?? [])].sort(),
  ];
  return Boolean(today && !isDeepStrictEqual(fields(today), fields(after)));
}

/** Rubrics that people have changed after the agent's latest change of them. */
export function editedByPeople(
  configuration: Configuration,
  /** Newest first. */
  changes: { status: string; after: unknown }[],
) {
  const latest = new Map<string, AgentRubric>();
  for (const { status, after } of changes) {
    const rubric = after as AgentRubric;
    if (status !== 'REVERTED' && !latest.has(rubric.id))
      latest.set(rubric.id, rubric);
  }
  return new Set(
    [...latest.values()]
      .filter((after) => changedSince(configuration, after))
      .map(({ id }) => id),
  );
}

/** Undoes one change on today's settings, so everything the owner did later stays. */
export function undoChange(
  configuration: Configuration,
  change: Pick<RubricChange, 'before' | 'after'>,
): Configuration {
  const rubrics = rubricsOf(configuration);
  const { before, after } = change;
  return {
    ...configuration,
    rubrics: before
      ? rubrics.map((rubric) =>
          rubric.id === before.id
            ? { ...rubric, goal: before.goal, description: before.description }
            : rubric,
        )
      : rubrics.filter(({ id }) => id !== after.id),
  };
}

/** Audience, topic, style and everything else belong to the owner. */
export function assertFrameUntouched(
  before: Configuration,
  after: Configuration,
) {
  const frame = (value: Configuration) => ({ ...value, rubrics: null });
  if (!isDeepStrictEqual(frame(before), frame(after)))
    throw new Error('CONTENT_AGENT_FRAME_CHANGED');
}
