import { aiRecord } from '../ai/ai-pricing';

/** The gateway returns { reply: string }; agents ask for one JSON object inside it. */
export function parseAgentReply(result: unknown): unknown {
  const reply = aiRecord(result).reply;
  if (typeof reply !== 'string') throw new Error('AGENT_REPLY_INVALID');
  const start = reply.indexOf('{');
  const end = reply.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('AGENT_REPLY_INVALID');
  try {
    return JSON.parse(reply.slice(start, end + 1)) as unknown;
  } catch {
    throw new Error('AGENT_REPLY_INVALID');
  }
}
