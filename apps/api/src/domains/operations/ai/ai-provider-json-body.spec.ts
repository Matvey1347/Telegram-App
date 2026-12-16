import { openAiJsonBody } from './ai-provider';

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
