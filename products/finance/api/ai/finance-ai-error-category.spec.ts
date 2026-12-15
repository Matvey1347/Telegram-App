import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { financeAiErrorCategory } from '@consumer-finance/api/ai/finance-ai-error-category';

describe('financeAiErrorCategory', () => {
  it('maps provider HTTP failures to PROVIDER_<status>', () => {
    const error = new BadGatewayException({ message: 'x', details: { providerStatus: 429 } });
    expect(financeAiErrorCategory(error)).toBe('PROVIDER_429');
  });

  it('maps invalid model output', () => {
    expect(financeAiErrorCategory(new BadGatewayException('Finance AI returned an invalid analysis'))).toBe('OUTPUT_INVALID');
  });

  it('maps unparseable model JSON', () => {
    expect(financeAiErrorCategory(new SyntaxError('bad json'))).toBe('OUTPUT_INVALID');
  });

  it('maps timeouts and aborts', () => {
    expect(financeAiErrorCategory(Object.assign(new Error('t'), { name: 'TimeoutError' }))).toBe('TIMEOUT');
  });

  it('maps rejected requests and unknown errors', () => {
    expect(financeAiErrorCategory(new BadRequestException('limit'))).toBe('REQUEST_REJECTED');
    expect(financeAiErrorCategory(new Error('boom'))).toBe('UNKNOWN');
  });

  it('maps a plain provider failure without status', () => {
    expect(financeAiErrorCategory(new BadGatewayException('Finance AI transcription request failed'))).toBe('PROVIDER_FAILED');
  });
});
