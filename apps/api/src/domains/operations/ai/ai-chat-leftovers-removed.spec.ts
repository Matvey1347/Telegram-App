import { AiModelRegistry } from './ai-model-registry';

describe('AI gateway: removed AI Posting chat modes', () => {
  const registry = new AiModelRegistry();

  it('no longer exposes transcription pricing or the chat-plan schema', () => {
    expect((registry as unknown as Record<string, unknown>).transcriptionPrice).toBeUndefined();
    expect(registry.schema('TELEGRAM_POSTING_PLAN').id).not.toBe('telegram_posting_chat_plan_v1');
    expect(registry.validate('TELEGRAM_POSTING_PLAN', { reply: 'x', setup: null, topic: null, revision: null })).toBe(false);
  });

  it('keeps the plan category and image mode used by channel analysis', () => {
    expect(registry.schema('TELEGRAM_POSTING_PLAN', true).id).toBe('telegram_posting_chat_vision_v1');
    expect(registry.validate('TELEGRAM_POSTING_PLAN', { reply: 'ok' }, true)).toBe(true);
  });
});
