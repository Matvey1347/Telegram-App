import { BadGatewayException, BadRequestException, HttpException } from '@nestjs/common';

/** Short, secret-free error code stored in the Finance AI usage journal. */
export function financeAiErrorCategory(error: unknown): string {
  if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) return 'TIMEOUT';
  if (error instanceof SyntaxError) return 'OUTPUT_INVALID';
  if (error instanceof BadRequestException) return 'REQUEST_REJECTED';
  if (error instanceof BadGatewayException) {
    const body = error.getResponse();
    const status = typeof body === 'object' && body
      ? (body as { details?: { providerStatus?: unknown } }).details?.providerStatus
      : undefined;
    if (typeof status === 'number') return `PROVIDER_${status}`;
    return /invalid|empty/i.test(error.message) ? 'OUTPUT_INVALID' : 'PROVIDER_FAILED';
  }
  if (error instanceof HttpException && error.getStatus() === 429) return 'SPEND_LIMIT';
  return 'UNKNOWN';
}
