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
/** Web image search needs the API's search tool, and other AI products are not posting. */
export const subscriptionSupports = (request: AiExecutionRequest) =>
  request.category.startsWith('TELEGRAM_POSTING_') &&
  !request.postingImageSearch &&
  !request.durableVersion;
export const subscriptionAdmission = (request: AiExecutionRequest) =>
  isSubscriptionImage(request) ? IMAGE : TEXT;
/** The model named on the command line. */
export const subscriptionCliModel = (request: AiExecutionRequest) =>
  isSubscriptionImage(request) ? IMAGE_WRAPPER_MODEL : TEXT_MODEL;
