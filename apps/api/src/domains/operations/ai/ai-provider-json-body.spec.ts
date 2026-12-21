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
  it('makes only the token-count request when a posting prompt exceeds its reservation', async () => {
    const registry = new AiModelRegistry();
    const provider = new AiProvider({ key: () => 'test' } as never, registry);
    const fetch = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ input_tokens: 101 })),
    );
    try {
      await expect(provider.execute('topic', {
        ...registry.category('TELEGRAM_POSTING_PLAN'), maxInputTokens: 100, enforceInputTokenLimit: true,
      })).resolves.toMatchObject({ generationStarted: false, errorCategory: 'INPUT_TOKEN_LIMIT' });
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(String(fetch.mock.calls[0][0])).toContain('/input_tokens');
    } finally {
      fetch.mockRestore();
    }
  });

  it('does not send generation when the lease deadline passes during token counting', async () => {
    const registry = new AiModelRegistry();
    const provider = new AiProvider({ key: () => 'test' } as never, registry);
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    const fetch = jest.spyOn(global, 'fetch').mockImplementation(async () => {
      clock.mockReturnValue(now + 100);
      return new Response(JSON.stringify({ input_tokens: 10 }));
    });
    try {
      await expect(provider.execute('topic', {
        ...registry.category('TELEGRAM_POSTING_PLAN'), enforceInputTokenLimit: true,
        dispatchDeadlineAt: new Date(now + 100),
      })).resolves.toMatchObject({ generationStarted: false, errorCategory: 'TIMEOUT' });
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      fetch.mockRestore();
      clock.mockRestore();
    }
  });
});
