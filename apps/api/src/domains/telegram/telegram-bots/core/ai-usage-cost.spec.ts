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

  it('uses a current, priced model for finance AI (gpt-5-mini was deprecated by OpenAI)', () => {
    expect(AI_MODEL_POLICY.FINANCE_EXTRACTION).not.toBe('gpt-5-mini');
    expect(AI_MODEL_POLICY.FINANCE_ANALYSIS).not.toBe('gpt-5-mini');
    for (const model of [
      AI_MODEL_POLICY.FINANCE_EXTRACTION,
      AI_MODEL_POLICY.FINANCE_ANALYSIS,
    ]) {
      expect(
        priceAiUsage(model, { inputTokens: 1_000_000, outputTokens: 1_000_000 })
          .estimatedCostMicros,
      ).not.toBeNull();
    }
  });
});
