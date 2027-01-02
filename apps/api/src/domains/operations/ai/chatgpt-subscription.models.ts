import type { AiPrice } from '@telegram-system/shared';
import type { AiExecutionRequest } from './ai-admission-request';

/** Average API price of one posting image on production, 2026-12-08..22 (604 images). The CLI does
 * not report image tokens, so the API equivalent of a subscription image is this estimate. */
const IMAGE_ESTIMATE_USD = '0.015';
const TEXT_MODEL = 'gpt-6.1-terra';
/** Only calls the built-in image tool; the picture itself is drawn by gpt-image-2. */
const IMAGE_WRAPPER_MODEL = 'gpt-6-luna';

export type SubscriptionAdmission = {
  modelId: string;
  timeoutMs: number;
  price: AiPrice & { imageUsd?: string };
};
const price = (
  modelId: string,
  tariffOf: string,
  [input, cached, write, output]: [string, string, string, string],
): AiPrice => ({
  provider: 'chatgpt',
  modelId,
  currency: 'USD',
  inputPerMillion: input,
  cachedInputPerMillion: cached,
  cacheWritePerMillion: write,
  outputPerMillion: output,
  version: 'openai-standard-2026-12-22',
  effectiveAt: '2026-12-22T00:00:00.000Z',
  verifiedAt: '2026-12-22T00:00:00.000Z',
  sourceUrl: `https://developers.openai.com/api/docs/models/${tariffOf}`,
});
const TEXT: SubscriptionAdmission = {
  modelId: TEXT_MODEL,
  timeoutMs: 120_000,
  price: price(TEXT_MODEL, TEXT_MODEL, ['1.00', '0.05', '1.25', '5.00']),
};
/** Reading many pages takes longer than writing a post; still inside the account lease. */
const CLIENT_SEARCH: SubscriptionAdmission = { ...TEXT, timeoutMs: 200_000 };
const IMAGE: SubscriptionAdmission = {
  modelId: 'gpt-image-2',
  timeoutMs: 150_000,
  price: {
    ...price('gpt-image-2', IMAGE_WRAPPER_MODEL, ['0.10', '0.01', '0.125', '0.50']),
    imageUsd: IMAGE_ESTIMATE_USD,
  },
};

export const isSubscriptionImage = (request: Pick<AiExecutionRequest, 'category'>) =>
  request.category === 'TELEGRAM_POSTING_IMAGE';
/** The search for clients may spend only the subscription: it never goes to the paid API. */
export const subscriptionOnly = (request: Pick<AiExecutionRequest, 'category'>) =>
  request.category === 'AGENT_CLIENT_SEARCH';
/** Posting and the search for clients; other AI products stay on the API. */
export const subscriptionSupports = (request: AiExecutionRequest) =>
  (request.category.startsWith('TELEGRAM_POSTING_') || subscriptionOnly(request)) &&
  !request.durableVersion;
export const subscriptionAdmission = (request: AiExecutionRequest) =>
  isSubscriptionImage(request) ? IMAGE : subscriptionOnly(request) ? CLIENT_SEARCH : TEXT;
/** The model named on the command line. */
export const subscriptionCliModel = (request: AiExecutionRequest) =>
  isSubscriptionImage(request) ? IMAGE_WRAPPER_MODEL : TEXT_MODEL;
