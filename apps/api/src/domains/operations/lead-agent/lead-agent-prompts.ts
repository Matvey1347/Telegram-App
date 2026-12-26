import { aiRecord } from '../ai/ai-pricing';
import { UNTRUSTED_DATA_RULE, wrapUntrusted } from '../ai/untrusted-content';
import type { LeadAlarm } from './lead-agent-alarms';
import { type LeadFact, unknownNumbers } from './lead-agent-facts';

const cut = (value: unknown, max: number) =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';
const rows = (value: unknown) =>
  Array.isArray(value) ? value.map(aiRecord) : [];

export const factLines = (facts: LeadFact[]) =>
  wrapUntrusted(
    'facts',
    facts
      .map(({ code, group, text }) => `${code} [${group}] ${text}`)
      .join('\n'),
  );
export const LEAD_ROLE = `You are the chief analyst of a small business that runs a network of Telegram channels, sells advertising in them, buys traffic and pays for AI. You report to the owner in plain Russian, without jargon, honestly, also when the news is bad. ${UNTRUSTED_DATA_RULE}`;

export type LeadAdvice = {
  summary: string;
  conclusions: { text: string; facts: string[] }[];
  decisions: { what: string; why: string; facts: string[] }[];
  theories: { theory: string; how: string; success: string; facts: string[] }[];
};

export function leadPrompt(input: {
  facts: LeadFact[];
  alarms: LeadAlarm[];
  /** Ideas of earlier reports: the owner has already seen them. */
  earlier: string[];
  /** What the owner has decided about earlier suggestions. */
  plan: string[];
}) {
  return {
    instructions: `${LEAD_ROLE}
Return one JSON object inside the reply field and nothing else.
Rules:
- Facts are already counted. Take numbers only from the facts and copy them exactly; better write without numbers, code adds them from "basedOn". A line with a number or a percentage that is not in the facts is dropped, also in decisions and theories; so do not count channels or clients yourself; only the length of a test in days is yours to choose. "success" names the number to watch and its direction, without a target of your own.
- "basedOn" lists the codes of facts a line rests on (for example K2, M1). A line without codes is dropped. Never invent codes.
- Connect different parts of the business: money, channels, bought traffic, clients, AI cost. Do not retell the facts one by one.
- Do not claim a cause that the facts do not prove. Say what is likely and how to check it.
- A decision is one concrete action for the owner this week with a clear object (which channel, which spending), not "improve" or "analyse".
- A theory is a small cheap experiment: what is changed, where, for how long, and which number decides. Do not repeat theories that are already being tested and earlier ideas.
- PLAN shows what the owner accepted, declined or finished. Never suggest a line of it again, also in other words. When the facts show how an accepted or finished line worked out, say it in conclusions.
- Channels keep their idea and audience: never advise to turn a channel into another kind of channel.
- When money or data are too few for a conclusion, say so.
Shape: {"summary":string,"conclusions":[{"text":string,"basedOn":[string]}],"decisions":[{"what":string,"why":string,"basedOn":[string]}],"theories":[{"theory":string,"how":string,"success":string,"basedOn":[string]}]}
"summary": the main thing in one or two sentences. "conclusions": 2-5. "decisions": 1-4, the most important first. "theories": 1-3.`,
    input: [
      `FACTS\n${factLines(input.facts)}`,
      `ALARMS\n${wrapUntrusted('alarms', input.alarms.map(({ text }) => text).join('\n') || 'none')}`,
      `EARLIER IDEAS\n${wrapUntrusted('earlier', input.earlier.join('\n') || 'none')}`,
      `PLAN\n${wrapUntrusted('plan', input.plan.join('\n') || 'none')}`,
    ].join('\n\n'),
  };
}

export function parseLeadAdvice(
  value: unknown,
  facts: LeadFact[],
  alarms: LeadAlarm[] = [],
): LeadAdvice {
  const data = aiRecord(value);
  const sources = [...facts, ...alarms].map(({ text }) => text);
  const based = (codes: unknown) =>
    (Array.isArray(codes) ? codes : [])
      .map((code) => facts.find((fact) => fact.code === code)?.text)
      .filter((text): text is string => Boolean(text))
      .slice(0, 3);
  // A number nobody counted is worse than no line at all.
  const honest = (...texts: string[]) =>
    !unknownNumbers(texts.join('\n'), sources).length;
  const advice: LeadAdvice = {
    summary: cut(data.summary, 400),
    conclusions: rows(data.conclusions)
      .map((row) => ({ text: cut(row.text, 400), facts: based(row.basedOn) }))
      .filter((row) => row.text && row.facts.length && honest(row.text))
      .slice(0, 5),
    decisions: rows(data.decisions)
      .map((row) => ({
        what: cut(row.what, 300),
        why: cut(row.why, 300),
        facts: based(row.basedOn),
      }))
      .filter(
        (row) => row.what && row.facts.length && honest(row.what, row.why),
      )
      .slice(0, 4),
    theories: rows(data.theories)
      .map((row) => ({
        theory: cut(row.theory, 300),
        how: cut(row.how, 300),
        success: cut(row.success, 200),
        facts: based(row.basedOn),
      }))
      .filter(
        (row) =>
          row.theory &&
          row.how &&
          row.facts.length &&
          honest(row.theory, row.how, row.success),
      )
      .slice(0, 3),
  };
  if (!honest(advice.summary)) advice.summary = '';
  if (!advice.conclusions.length || !advice.decisions.length)
    throw new Error('AGENT_REPLY_INVALID');
  return advice;
}
