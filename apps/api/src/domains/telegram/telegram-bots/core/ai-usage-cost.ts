export const AI_MODEL_POLICY = {
  FINANCE_EXTRACTION: 'gpt-5.4-mini',
  FINANCE_ANALYSIS: 'gpt-5.4-mini',
  VOICE_TRANSCRIPTION: 'gpt-4o-mini-transcribe',
} as const;

const PRICING_VERSION = 'openai-2026-08-22';
const prices: Record<
  string,
  { input: number; cached: number; output: number }
> = {
  // gpt-5-mini was deprecated by OpenAI (404 model_not_found); kept to price old usage rows.
  'gpt-5-mini': { input: 250_000, cached: 25_000, output: 2_000_000 },
  // https://developers.openai.com/api/docs/models/gpt-5.4-mini: $0.75 / $0.075 cached / $4.50 per 1M tokens.
  'gpt-5.4-mini': { input: 750_000, cached: 75_000, output: 4_500_000 },
  'gpt-4o-mini-transcribe': { input: 1_250_000, cached: 0, output: 5_000_000 },
};

export type AiTokenUsage = {
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  inputAudioTokens?: number;
  outputAudioTokens?: number;
};

export function priceAiUsage(model: string, usage: AiTokenUsage) {
  const validCount = (value: number | undefined): value is number =>
    value !== undefined &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= 2147483647;
  const safeUsage = Object.fromEntries(
    Object.entries(usage).map(([key, value]) => [
      key,
      validCount(value) ? value : null,
    ]),
  ) as { [K in keyof AiTokenUsage]?: number | null };
  const price = prices[model];
  if (!price)
    return {
      ...safeUsage,
      pricingVersion: null,
      estimatedCostMicros: null,
      inputPriceMicrosPerMillion: null,
      cachedInputPriceMicrosPerMillion: null,
      outputPriceMicrosPerMillion: null,
    };
  const audio = model === AI_MODEL_POLICY.VOICE_TRANSCRIPTION;
  const input = audio ? usage.inputAudioTokens : usage.inputTokens;
  const output = audio ? usage.outputAudioTokens : usage.outputTokens;
  const cached =
    usage.cachedInputTokens === undefined ? 0 : usage.cachedInputTokens;
  if (
    !validCount(input) ||
    !validCount(output) ||
    !validCount(cached) ||
    cached > input
  ) {
    return {
      ...safeUsage,
      pricingVersion: PRICING_VERSION,
      estimatedCostMicros: null,
      inputPriceMicrosPerMillion: price.input,
      cachedInputPriceMicrosPerMillion: price.cached,
      outputPriceMicrosPerMillion: price.output,
    };
  }
  const billableInput = input - cached;
  const billableOutput = output;
  const estimatedCostMicros = Math.round(
    (billableInput * price.input +
      cached * price.cached +
      billableOutput * price.output) /
      1_000_000,
  );
  return {
    ...safeUsage,
    pricingVersion: PRICING_VERSION,
    estimatedCostMicros,
    inputPriceMicrosPerMillion: price.input,
    cachedInputPriceMicrosPerMillion: price.cached,
    outputPriceMicrosPerMillion: price.output,
  };
}
