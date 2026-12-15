import { AI_MODEL_POLICY, priceAiUsage } from './ai-usage-cost';

describe('priceAiUsage', () => {
  it('prices regular, cached, and output tokens with the persisted catalog snapshot', () => {
    expect(
      priceAiUsage('gpt-5-mini', {
        inputTokens: 1_000_000,
        cachedInputTokens: 200_000,
        outputTokens: 100_000,
      }),
    ).toMatchObject({
      estimatedCostMicros: 405_000,
      inputPriceMicrosPerMillion: 250_000,
      cachedInputPriceMicrosPerMillion: 25_000,
      outputPriceMicrosPerMillion: 2_000_000,
      pricingVersion: 'openai-2026-08-22',
    });
  });

  it('uses audio token rates for transcription and marks unknown models unpriced', () => {
    expect(
      priceAiUsage('gpt-4o-mini-transcribe', {
        inputAudioTokens: 1_000,
        outputAudioTokens: 10,
      }),
    ).toMatchObject({ estimatedCostMicros: 1_300 });
    expect(priceAiUsage('future-model', { inputTokens: 100 })).toMatchObject({
      estimatedCostMicros: null,
      pricingVersion: null,
    });
  });

  it('does not treat a missing provider usage payload as a zero-cost request', () => {
    expect(priceAiUsage('gpt-5-mini', {})).toMatchObject({
      estimatedCostMicros: null,
      pricingVersion: 'openai-2026-08-22',
    });
  });

  it('does not price incomplete or inconsistent token counts as complete usage', () => {
    for (const usage of [
      { inputTokens: 100 },
      { outputTokens: 10 },
      { inputTokens: 100, outputTokens: 10, cachedInputTokens: 101 },
      {
        inputTokens: 100,
        outputTokens: 10,
        cachedInputTokens: null as unknown as number,
      },
      { inputTokens: -1, outputTokens: 10 },
    ]) {
      expect(priceAiUsage('gpt-5-mini', usage).estimatedCostMicros).toBeNull();
    }
    expect(
      priceAiUsage('gpt-4o-mini-transcribe', { inputAudioTokens: 100 })
        .estimatedCostMicros,
    ).toBeNull();
    expect(
      priceAiUsage('gpt-5-mini', { inputTokens: 1.5, outputTokens: 2 }),
    ).toMatchObject({ inputTokens: null, estimatedCostMicros: null });
  });
});

describe('AI_MODEL_POLICY', () => {
  it('does not use the retired gpt-5-mini (provider returns model_not_found) and every policy model is priced', () => {
    for (const model of Object.values(AI_MODEL_POLICY)) {
      expect(model).not.toBe('gpt-5-mini');
      expect(
        priceAiUsage(model, {
          inputTokens: 1000,
          outputTokens: 100,
          inputAudioTokens: 1000,
          outputAudioTokens: 100,
        }).estimatedCostMicros,
      ).not.toBeNull();
    }
  });
});
