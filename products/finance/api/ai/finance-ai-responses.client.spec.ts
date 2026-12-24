import { BadGatewayException } from '@nestjs/common';
import { requestFinanceStructuredResponse } from '@consumer-finance/api/ai/finance-ai-responses.client';

describe('requestFinanceStructuredResponse', () => {
  const originalFetch = global.fetch;
  const input = {
    apiKey: 'test-key',
    model: 'gpt-5-mini',
    profileId: 'profile-1',
    content: [{ type: 'input_text', text: 'hello' }],
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['answer'],
      properties: { answer: { type: 'string' } },
    },
    schemaName: 'test_response',
    maxOutputTokens: 100,
    providerFailureMessage: 'Finance assistant request failed',
  };

  afterEach(() => {
    global.fetch = originalFetch;
  });

  function response(status: number, body: Record<string, unknown>) {
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: new Headers({ 'x-request-id': `request-${status}` }),
      json: jest.fn().mockResolvedValue(body),
    } as unknown as Response;
  }

  it('routes requests sharing a constant prefix to one prompt cache', async () => {
    const fetchMock = jest.fn().mockResolvedValue(response(200, { output_text: '{}' }));
    global.fetch = fetchMock as never;
    for (const [text, instructions] of [['one', 'Rules'], ['two', 'Rules'], ['one', 'Other rules']])
      await requestFinanceStructuredResponse({ ...input, instructions, content: [{ type: 'input_text', text }] });
    const keys = fetchMock.mock.calls.map(
      ([, init]) => (JSON.parse((init as RequestInit).body as string) as { prompt_cache_key?: string }).prompt_cache_key,
    );
    expect(keys[0]).toMatch(/^[0-9a-f]{32}$/);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('retries one transient provider failure and returns the recovered response', async () => {
    const requestIds: string[] = [];
    let attempt = 0;
    const fetchMock = jest.fn(
      (_url: string | URL | Request, init?: RequestInit) => {
        requestIds.push(
          new Headers(init?.headers).get('X-Client-Request-Id') || '',
        );
        attempt += 1;
        return Promise.resolve(
          attempt === 1
            ? response(502, { error: { type: 'server_error' } })
            : response(200, { output_text: '{"answer":"ok"}' }),
        );
      },
    );
    global.fetch = fetchMock as never;

    await expect(requestFinanceStructuredResponse(input)).resolves.toEqual({
      text: '{"answer":"ok"}',
      usage: undefined,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(requestIds).toHaveLength(2);
    expect(requestIds.every((requestId) => requestId.length > 0)).toBe(true);
  });

  it('recovers a second transient gateway failure within the same assistant request', async () => {
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(response(502, { error: { type: 'server_error' } }))
      .mockResolvedValueOnce(response(502, { error: { type: 'server_error' } }))
      .mockResolvedValueOnce(response(200, { output_text: '{"answer":"ok"}' }));
    global.fetch = fetchMock as never;
    await expect(requestFinanceStructuredResponse(input)).resolves.toMatchObject({ text: '{"answer":"ok"}' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('forwards structured output deltas and returns the completed usage', async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"{\\"message\\":\\"Hel"}\n\n',
          ),
        );
        controller.enqueue(
          encoder.encode(
            'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"lo\\"}"}\n\n' +
              'event: response.completed\ndata: {"type":"response.completed","response":{"usage":{"input_tokens":12,"output_tokens":3}}}\n\n' +
              'data: [DONE]\n\n',
          ),
        );
        controller.close();
      },
    });
    global.fetch = jest.fn().mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    ) as never;
    const deltas: string[] = [];

    await expect(
      requestFinanceStructuredResponse({
        ...input,
        onOutputTextDelta: (delta) => deltas.push(delta),
      }),
    ).resolves.toEqual({
      text: '{"message":"Hello"}',
      usage: { input_tokens: 12, output_tokens: 3 },
    });
    expect(deltas).toEqual(['{"message":"Hel', 'lo"}']);
    const calls = (global.fetch as jest.Mock).mock.calls as Array<
      [string, RequestInit]
    >;
    const requestBody = calls[0][1].body;
    expect(typeof requestBody).toBe('string');
    expect(JSON.parse(requestBody as string)).toMatchObject({
      stream: true,
    });
  });

  it('keeps the measured usage and marks an incomplete streamed reply', async () => {
    global.fetch = jest.fn().mockResolvedValue(new Response(
      'data: {"type":"response.output_text.delta","delta":"partial"}\n\n' +
      'data: {"type":"response.incomplete","response":{"usage":{"input_tokens":120,"output_tokens":900},"incomplete_details":{"reason":"max_output_tokens"}}}\n\n',
      { status: 200 },
    )) as never;

    await expect(requestFinanceStructuredResponse({
      ...input,
      reasoningEffort: 'low',
      onOutputTextDelta: jest.fn(),
    })).resolves.toEqual({
      text: undefined,
      usage: { input_tokens: 120, output_tokens: 900 },
      incompleteReason: 'max_output_tokens',
    });
    const [, request] = (global.fetch as jest.Mock).mock.calls[0];
    expect(JSON.parse(request.body).reasoning).toEqual({ effort: 'low' });
  });

  it('does not retry a rejected credential', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValue(response(401, { error: { type: 'invalid_request' } }));
    global.fetch = fetchMock as never;

    await expect(requestFinanceStructuredResponse(input)).rejects.toThrow(
      'Finance AI credential is invalid',
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('preserves provider diagnostics after the bounded retry fails', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      response(503, {
        error: { code: 'server_is_overloaded' },
      }),
    ) as never;

    try {
      await requestFinanceStructuredResponse(input);
      throw new Error('Expected the provider request to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(BadGatewayException);
      expect((error as BadGatewayException).getResponse()).toMatchObject({
        code: 'FINANCE_AI_PROVIDER_ERROR',
        details: {
          providerStatus: 503,
          providerCode: 'server_is_overloaded',
          providerRequestId: 'request-503',
        },
      });
    }
  });
});
