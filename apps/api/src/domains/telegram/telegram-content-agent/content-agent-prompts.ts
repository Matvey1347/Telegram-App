import {
  UNTRUSTED_DATA_RULE,
  wrapUntrusted,
} from '../../operations/ai/untrusted-content';
import { aiRecord } from '../../operations/ai/ai-pricing';
import {
  configurationLanguage,
  type ContentAgentChannel,
} from './content-agent-data.service';
import {
  formatLimit,
  FORMATS,
  type Format,
  type RubricProposal,
} from './content-agent-guard';
import type { RubricStats, ScoredPost } from './content-agent-metrics';

export type CommentTheme = { theme: string; need: string; mentions: number };
export type PastChange = { title: string; status: string; outcome: string };

const cut = (value: unknown, max: number) =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';
const rows = (value: unknown) =>
  Array.isArray(value) ? value.map(aiRecord) : [];
const strings = (value: unknown, max: number, count: number) =>
  Array.isArray(value)
    ? value
        .map((item) => cut(item, max))
        .filter(Boolean)
        .slice(0, count)
    : [];
const round = (value: number | null) =>
  value === null ? null : Math.round(value * 100) / 100;

const LANGUAGES: Record<string, string> = {
  uk: 'Ukrainian',
  ru: 'Russian',
  en: 'English',
};
const JSON_ONLY =
  'Return one JSON object inside the reply field and nothing else.';

export function commentsPrompt(
  posts: { post: { text: string }; texts: string[] }[],
) {
  return {
    instructions: `You read what people write under posts of a Telegram channel and find what they need. ${UNTRUSTED_DATA_RULE} ${JSON_ONLY}
Shape: {"themes":[{"theme":string,"need":string,"mentions":number}]}. At most 6 themes, the most frequent first. "theme": what people talk about; "need": what they want from the channel or react to. "mentions": how many of the given comments say it. Ignore spam, ads, greetings and single emoji. Never name or describe a particular person. Write in Russian. If nothing is useful, return an empty list.`,
    input: posts
      .map(
        ({ post, texts }, index) =>
          `POST ${index + 1}: ${wrapUntrusted('post', post.text.slice(0, 200))}\nCOMMENTS:\n${wrapUntrusted('comments', texts.map((text) => `- ${text}`).join('\n'))}`,
      )
      .join('\n\n'),
  };
}

export function parseThemes(value: unknown, comments: number): CommentTheme[] {
  return rows(aiRecord(value).themes)
    .map((row) => ({
      theme: cut(row.theme, 160),
      need: cut(row.need, 240),
      mentions: Math.min(comments, Math.max(1, Number(row.mentions) || 1)),
    }))
    .filter(({ theme }) => theme)
    .slice(0, 6);
}

const languageSuffix = ({ configuration }: ContentAgentChannel) =>
  LANGUAGES[configurationLanguage(configuration)] ?? '';

export function decisionPrompt(input: {
  channel: ContentAgentChannel;
  stats: ReadonlyMap<string, RubricStats>;
  best: ScoredPost[];
  worst: ScoredPost[];
  themes: CommentTheme[];
  past: PastChange[];
  testing: string[];
  slots: number;
}) {
  const { channel } = input;
  // The language in the field name keeps the model from mixing two close languages.
  const suffix = languageSuffix(channel);
  const post = (prefix: string) => (item: ScoredPost, index: number) =>
    `${prefix}${index + 1} score=${round(item.score)} views=${item.views} reactions=${item.reactions} forwards=${item.forwards} comments=${item.comments}\n${wrapUntrusted('post', item.text.slice(0, 350) || '(image without text)')}`;
  return {
    instructions: `You are the content editor of one Telegram channel. Once a week you look at results and propose small tests that make the channel more useful for the SAME audience, on the SAME topic, in the SAME style. ${UNTRUSTED_DATA_RULE} ${JSON_ONLY}
Hard rules:
- The channel idea, audience, topic and style are fixed. Never pull the channel towards a format only because it collects more reactions or forwards. Example: a women's magazine must not turn into a page of quotes.
- Keep the variety of rubrics. Prefer a missing angle of the channel's own topic over one more copy of what already works.
- A rubric is a reusable editorial format, not one post. "description${suffix}" is the full instruction for the writer: structure, what is inside, what to avoid, one short example. 300-900 characters. Follow the way existing rubrics are written.
- "name${suffix}", "goal${suffix}" and "description${suffix}" are instructions for the writer of the channel, so they are ALWAYS in its language: ${suffix || 'as in the frame'}. "hypothesisRussian" and "observationsRussian" are written in Russian for the owner in plain words, even when the channel is in Ukrainian. "hypothesisRussian": what readers get and which result should improve, 1-2 sentences.
- "basedOn" lists codes of the data that led to the idea: B1.. best posts, W1.. weak posts, R:<rubric id>, C1.. comment themes. Never invent codes and never write numbers yourself.
- First classify the existing rubrics by format and count them. After your change one format may hold at most ${formatLimit(channel.rubrics.length + 1)} rubrics, so a new rubric needs a format that still has room; code refuses the rest. Only in a channel made almost entirely of one format is that format its idea.
- Do not repeat past ideas that failed. The channel must keep moving: when slots are free, give at least one careful ADD_RUBRIC that answers a comment theme, a strong post, or an angle of the topic no rubric covers yet. Return none only when every honest idea breaks a rule above.
- EDIT_RUBRIC only for a rubric whose results are clearly weak; it rewrites goal and description, keeping its idea.
Shape: {"formats":[{"rubricId":string,"format":string}],"observationsRussian":[string],"proposals":[{"kind":"ADD_RUBRIC"|"EDIT_RUBRIC","rubricId":string|null,"name${suffix}":string,"emoji":string,"goal${suffix}":string,"description${suffix}":string,"sphereId":string|null,"lengthIds":[string],"format":string,"hypothesisRussian":string,"basedOn":[string]}]}
"formats" classifies EVERY existing rubric. Allowed formats: ${Object.keys(FORMATS).join(', ')}. "observationsRussian": 2-4 short conclusions about what this audience values. "proposals": up to ${input.slots ? input.slots + 2 : 0} different ideas, best first; the first ${input.slots} that pass the rules are used. score 1 is a usual post of this channel.`,
    input: [
      `CHANNEL FRAME (fixed)\n${JSON.stringify({
        title: channel.title,
        topic: cut(channel.configuration.topic, 3500),
        audience: cut(channel.configuration.audience, 1200),
        style: cut(channel.configuration.style, 1200),
        language: channel.configuration.language,
      })}`,
      `RUBRICS\n${channel.rubrics
        .map((rubric) => {
          const result = input.stats.get(rubric.id);
          return JSON.stringify({
            id: rubric.id,
            name: rubric.name,
            goal: rubric.goal.slice(0, 200),
            description: rubric.description.slice(0, 350),
            posts: result?.posts ?? 0,
            score: round(result?.score ?? null),
            underTest: input.testing.includes(rubric.id),
          });
        })
        .join('\n')}`,
      `SPHERES ${JSON.stringify(channel.spheres.slice(0, 60))}`,
      `LENGTHS ${JSON.stringify(channel.lengths)}`,
      `BEST POSTS\n${input.best.map(post('B')).join('\n')}`,
      `WEAK POSTS\n${input.worst.map(post('W')).join('\n')}`,
      `COMMENT THEMES\n${input.themes.map((theme, index) => `C${index + 1} ${wrapUntrusted('comment_theme', JSON.stringify(theme))}`).join('\n') || 'none'}`,
      `PAST IDEAS\n${JSON.stringify(input.past)}`,
    ].join('\n\n'),
  };
}

export type Decision = {
  formats: Map<string, Format>;
  observations: string[];
  proposals: (Omit<RubricProposal, 'evidence'> & { basedOn: string[] })[];
};
const format = (value: unknown): Format =>
  typeof value === 'string' && value in FORMATS ? (value as Format) : 'other';

export function parseDecision(
  value: unknown,
  channel: ContentAgentChannel,
): Decision {
  const suffix = languageSuffix(channel);
  const data = aiRecord(value);
  if (!Array.isArray(data.proposals)) throw new Error('AGENT_REPLY_INVALID');
  return {
    formats: new Map(
      rows(data.formats).map((row) => [
        cut(row.rubricId, 128),
        format(row.format),
      ]),
    ),
    observations: strings(data.observationsRussian, 300, 4),
    proposals: rows(data.proposals)
      .slice(0, 4)
      .map((row) => ({
        kind: row.kind === 'EDIT_RUBRIC' ? 'EDIT_RUBRIC' : 'ADD_RUBRIC',
        rubricId: cut(row.rubricId, 128) || null,
        name: cut(row[`name${suffix}`], 120),
        emoji: cut(row.emoji, 8),
        goal: cut(row[`goal${suffix}`], 1000),
        description: cut(row[`description${suffix}`], 2000),
        sphereId: cut(row.sphereId, 128) || null,
        lengthIds: strings(row.lengthIds, 128, 10),
        format: format(row.format),
        hypothesis: cut(row.hypothesisRussian, 600),
        basedOn: strings(row.basedOn, 140, 6),
      })),
  };
}

/** A second look by a reader who sees only the frame, not the numbers that tempt. */
export function framePrompt(
  channel: ContentAgentChannel,
  proposals: { name: string; goal: string; description: string }[],
) {
  return {
    instructions: `You protect the idea of a Telegram channel. For every proposed rubric decide whether a regular reader would find it natural for this channel: same audience, same topic, same style. Refuse a rubric that belongs to another kind of channel, needs facts the writer cannot have (readers' real stories, photos, results of votes), promises medical, legal or financial results, or asks to publish advertising. ${UNTRUSTED_DATA_RULE} ${JSON_ONLY}
Shape: {"verdicts":[{"index":number,"fits":boolean,"reasonRussian":string}]}. "reasonRussian" is in Russian, one short sentence.`,
    input: `CHANNEL ${JSON.stringify({
      title: channel.title,
      topic: cut(channel.configuration.topic, 3500),
      audience: cut(channel.configuration.audience, 1200),
      style: cut(channel.configuration.style, 1200),
      rubrics: channel.rubrics.map(({ name }) => name),
    })}\nPROPOSALS ${wrapUntrusted(
      'proposals',
      JSON.stringify(
        proposals.map(({ name, goal, description }, index) => ({
          index,
          name,
          goal,
          description,
        })),
      ),
    )}`,
  };
}

export function parseVerdicts(value: unknown) {
  const verdicts = aiRecord(value).verdicts;
  if (!Array.isArray(verdicts)) throw new Error('AGENT_REPLY_INVALID');
  return new Map(
    rows(verdicts).map((row) => [
      Number(row.index),
      { fits: row.fits === true, reason: cut(row.reasonRussian, 240) },
    ]),
  );
}
