import { createHash } from 'crypto';
import { operationFingerprint } from './ai-admission.service';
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

describe('operationFingerprint backward compatibility', () => {
  it('keeps the pre-removal hash for requests that never used chatPlan/audio', () => {
    const request = {
      workspaceId: 'w', category: 'SUPPORT_ASSISTANT', operationId: '2026-12-16:00000000-0000-4000-8000-000000000000',
      mode: 'MANUAL', input: 'hello',
    } as unknown as Parameters<typeof operationFingerprint>[0];
    const legacy = createHash('sha256')
      .update(JSON.stringify(['SUPPORT_ASSISTANT', 'MANUAL', 'hello', false, false, null, null]))
      .digest('hex');
    expect(operationFingerprint(request)).toBe(legacy);
  });
});
