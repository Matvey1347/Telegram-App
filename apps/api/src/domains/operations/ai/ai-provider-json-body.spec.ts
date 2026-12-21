import { AiModelRegistry } from './ai-model-registry';
import { AiProvider, openAiJsonBody } from './ai-provider';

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

describe('paid Responses dispatch', () => {
  it('rechecks the dispatch guard after the token count completes', async () => {
    const registry = new AiModelRegistry();
    const provider = new AiProvider({ key: () => 'fixture' } as never, registry);
    let allowed = true;
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      allowed = false;
      return new Response('{"input_tokens":42}');
    });
    try {
      await expect(provider.execute(
        'Post topic',
        registry.category('TELEGRAM_POSTING_TEXT'),
        undefined, undefined, undefined, false, undefined, undefined,
        async (send) => allowed ? send() : null,
      )).resolves.toMatchObject({
        generationStarted: false,
        errorCategory: 'PROVIDER_NOT_DISPATCHED',
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0][0]).toBe('https://api.openai.com/v1/responses/input_tokens');
    } finally {
      fetchMock.mockRestore();
    }
  });
});
