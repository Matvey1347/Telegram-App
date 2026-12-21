import { AiProvider, openAiJsonBody } from './ai-provider';
import { AiModelRegistry } from './ai-model-registry';


describe('openAiJsonBody', () => {
  it('drops half of an emoji left by a length cut, which OpenAI rejects as invalid JSON', () => {
    // A prompt slice that ends inside 💌 leaves a lone high surrogate (task 193, planning failed with invalid_json).
    const cut = 'Листівка 💌'.slice(0, -1);
    const body = openAiJsonBody({
      input: [
        { content: `${cut}\nCALENDAR`, keep: 'день 🌙', low: '\udc8c x' },
      ],
    });
    expect(body).not.toMatch(/\\ud[89a-f][0-9a-f]{2}/iu);
    expect(JSON.parse(body)).toEqual({
      input: [{ content: 'Листівка \nCALENDAR', keep: 'день 🌙', low: ' x' }],
    });
  });
});

describe('AiProvider capped posting', () => {
  it('keeps the existing input-token check for lead classification', async () => {
    const registry = new AiModelRegistry();
    const provider = new AiProvider({ key: () => 'test' } as never, registry);
    const fetch = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ input_tokens: 101 })),
    );
    try {
      await expect(provider.execute('topic', {
        ...registry.category('LEAD_AD_CLASSIFICATION'), maxInputTokens: 100,
      })).resolves.toMatchObject({ generationStarted: false, errorCategory: 'INPUT_TOKEN_LIMIT' });
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(String(fetch.mock.calls[0][0])).toContain('/input_tokens');
    } finally {
      fetch.mockRestore();
    }
  });

  it('dispatches bounded vision without a separate input-token request', async () => {
    const registry = new AiModelRegistry();
    const provider = new AiProvider({ key: () => 'test' } as never, registry);
    const fetch = jest.spyOn(global, 'fetch').mockResolvedValue(Response.json({
      model: 'gpt-5.4-mini-2026-03-17', status: 'completed',
      usage: { input_tokens: 500, output_tokens: 20 },
      output: [{ content: [{ type: 'output_text', text: '{"reply":"Photo reviewed"}' }] }],
    }));
    try {
      await expect(provider.execute('topic', {
        ...registry.category('TELEGRAM_POSTING_REVIEW'),
        dispatchCapped: (send) => send(),
      }, undefined, undefined, { mime: 'image/jpeg', data: Buffer.from([255, 216, 255, 1]) }))
        .resolves.toMatchObject({ generationStarted: true, errorCategory: null });
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(String(fetch.mock.calls[0][0])).toMatch(/\/responses$/);
    } finally {
      fetch.mockRestore();
    }
  });

  it('does not send any provider request when the lease expires while waiting for the dispatch lock', async () => {
    const registry = new AiModelRegistry();
    const provider = new AiProvider({ key: () => 'test' } as never, registry);
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    const fetch = jest.spyOn(global, 'fetch');
    try {
      await expect(provider.execute('topic', {
        ...registry.category('TELEGRAM_POSTING_PLAN'),
        dispatchDeadlineAt: new Date(now + 100),
        dispatchCapped: (send) => {
          clock.mockReturnValue(now + 100);
          return send();
        },
      })).resolves.toMatchObject({ generationStarted: false, errorCategory: 'AI_BATCH_BUDGET_DISPATCH_EXPIRED' });
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      fetch.mockRestore();
      clock.mockRestore();
    }
  });
});
