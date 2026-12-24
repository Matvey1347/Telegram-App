import { BadGatewayException, Logger } from '@nestjs/common';
import { FinanceAiAnalyticsService } from '@consumer-finance/api/ai/finance-ai-analytics.service';

describe('FinanceAiAnalyticsService', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  function setup() {
    const prisma = {
      aiUsageEvent: {
        update: jest.fn().mockResolvedValue({}),
        create: jest.fn().mockResolvedValue({}),
      },
    };
    const credentials = {
      key: jest.fn().mockResolvedValue('openai-key'),
    };
    return {
      prisma,
      credentials,
      service: new FinanceAiAnalyticsService(
        prisma as never,
        credentials as never,
      ),
    };
  }

  it('attributes an unreserved assistant request to its bot runtime and user', async () => {
    const { service, prisma } = setup();
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        output_text: JSON.stringify({ kind: 'ANSWER', message: 'Hello', operations: [] }),
        usage: { input_tokens: 80, output_tokens: 20 },
      }),
    }) as never;
    await service.routeAssistantMessage({
      profileId: 'profile', botIntegrationId: 'bot', locale: 'en',
      text: 'Hello', history: [], facts: {},
      usageContext: { workspaceId: 'workspace', telegramBotUserId: 'user', runtimeInstanceId: 'runtime' },
    });
    const sent = JSON.parse(jest.mocked(global.fetch).mock.calls[0][1]!.body as string) as {
      input: Array<{ content: Array<{ text: string }> }>;
    };
    const prompt = sent.input[0].content[0].text;
    expect(prompt.indexOf('Finance context')).toBeLessThan(prompt.indexOf('Conversation'));
    expect(prisma.aiUsageEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        workspaceId: 'workspace', botIntegrationId: 'bot', telegramBotUserId: 'user',
        runtimeInstanceId: 'runtime', status: 'SUCCEEDED', inputTokens: 80,
      }),
    });
  });

  it('logs a redacted provider failure reason and still records the failed usage', async () => {
    const { service, prisma } = setup();
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 400,
      headers: { get: () => 'req_123' },
      json: async () => ({ error: { code: 'invalid_json_schema' } }),
    }) as never;
    await expect(
      service.routeAssistantMessage({
        profileId: 'profile', botIntegrationId: 'bot', locale: 'en',
        text: 'Hello', history: [], facts: {},
        usageContext: { workspaceId: 'workspace', telegramBotUserId: 'user', runtimeInstanceId: 'runtime' },
      }),
    ).rejects.toBeInstanceOf(BadGatewayException);
    const line = warn.mock.calls.map(String).join('\n');
    expect(line).toContain('"providerStatus":400');
    expect(line).toContain('invalid_json_schema');
    expect(line).toContain('req_123');
    expect(line).not.toContain('openai-key');
    expect(prisma.aiUsageEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ status: 'FAILED' }),
    });
    warn.mockRestore();
  });

  it('generates bounded analysis and completes the reserved usage event', async () => {
    const { service, prisma } = setup();
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({
        output_text: JSON.stringify({
          answer: 'Expenses increased in the selected period.',
          suggestedQuestions: ['Which category changed most?'],
        }),
        usage: { input_tokens: 120, output_tokens: 25 },
      }),
    });
    global.fetch = fetchMock;

    await expect(
      service.interpret({
        profileId: 'profile-1',
        botIntegrationId: 'bot-1',
        question: 'What changed?',
        locale: 'en',
        facts: { summary: { income: '100', expenses: '40' } },
        reservationId: 'reservation-1',
      }),
    ).resolves.toEqual({
      answer: 'Expenses increased in the selected period.',
      suggestedQuestions: ['Which category changed most?'],
    });
    const fetchCalls = fetchMock.mock.calls as unknown as Array<
      [RequestInfo | URL, RequestInit?]
    >;
    const requestBody = fetchCalls[0]?.[1]?.body;
    expect(typeof requestBody).toBe('string');
    const body = JSON.parse(requestBody as string) as {
      store: boolean;
      max_output_tokens: number;
      input: Array<{ content: Array<{ text: string }> }>;
    };
    expect(body.store).toBe(false);
    expect(body.max_output_tokens).toBe(700);
    expect(body.input[0].content[0].text).toContain('Aggregate facts');
    const updateCalls = prisma.aiUsageEvent.update.mock
      .calls as unknown as Array<
      [{ where: { id: string }; data: { status: string } }]
    >;
    expect(updateCalls.at(-1)?.[0].where.id).toBe('reservation-1');
    expect(updateCalls.at(-1)?.[0].data.status).toBe('SUCCEEDED');
  });

  it('marks the reservation failed for invalid provider output', async () => {
    const { service, prisma } = setup();
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({ output_text: '{"answer":""}' }),
    }) as never;

    await expect(
      service.interpret({
        profileId: 'profile-1',
        botIntegrationId: 'bot-1',
        question: 'What changed?',
        locale: 'en',
        facts: { summary: {} },
        reservationId: 'reservation-1',
      }),
    ).rejects.toBeInstanceOf(BadGatewayException);
    const updateCalls = prisma.aiUsageEvent.update.mock
      .calls as unknown as Array<[{ data: { status: string } }]>;
    expect(updateCalls.at(-1)?.[0].data.status).toBe('FAILED');
    expect(
      (updateCalls.at(-1)?.[0].data as { errorCategory?: string }).errorCategory,
    ).toBe('OUTPUT_INVALID');
  });

  it('routes one assistant message to the right Finance function', async () => {
    const { service } = setup();
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({
        output_text: JSON.stringify({
          kind: 'GUIDANCE',
          message: 'Use debts because this money is still owed to you.',
          recommendedScreen: 'debts',
          operations: [],
        }),
        usage: { input_tokens: 80, output_tokens: 20 },
      }),
    });
    global.fetch = fetchMock as never;

    await expect(
      service.routeAssistantMessage({
        profileId: 'profile-1',
        botIntegrationId: 'bot-1',
        locale: 'en',
        text: 'A friend still owes me 25 PLN',
        history: [],
        facts: { accountBalances: [], recentTransactions: [] },
        reservationId: 'reservation-1',
        usageContext: {
          workspaceId: 'workspace-1',
          telegramBotUserId: 'user-1',
        },
      }),
    ).resolves.toEqual({
      kind: 'GUIDANCE',
      message: 'Use debts because this money is still owed to you.',
      recommendedScreen: 'debts',
      operations: [],
    });

    const fetchCalls = fetchMock.mock.calls as unknown as Array<
      [RequestInfo | URL, RequestInit?]
    >;
    const requestBody = fetchCalls[0]?.[1]?.body;
    expect(typeof requestBody).toBe('string');
    const body = JSON.parse(requestBody as string) as {
      text: {
        format: {
          schema: {
            properties: {
              operations: { items: unknown };
            };
          };
        };
      };
    };
    type ObjectSchema = {
      required: string[];
      properties: Record<string, unknown>;
    };
    const operationSchema = body.text.format.schema.properties.operations
      .items as ObjectSchema;
    expect(operationSchema.required).toEqual(
      Object.keys(operationSchema.properties),
    );
    const lineItemSchema = (
      operationSchema.properties.items as { items: ObjectSchema }
    ).items;
    expect(lineItemSchema.required).toEqual(
      Object.keys(lineItemSchema.properties),
    );
  });

  it('normalizes nullable strict-schema fields before returning a record', async () => {
    const { service } = setup();
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({
        output_text: JSON.stringify({
          kind: 'RECORD',
          message: 'I prepared the expense for confirmation.',
          recommendedScreen: null,
          operations: [
            {
              type: 'EXPENSE',
              amount: '25',
              economicAmount: null,
              purpose: null,
              necessity: null,
              currency: 'PLN',
              description: 'Coffee',
              occurredAt: new Date().toISOString(),
              accountHint: null,
              merchantDisplay: null,
              items: [
                {
                  displayName: 'Coffee',
                  quantity: null,
                  unitPrice: null,
                  totalAmount: '25',
                  currency: 'PLN',
                },
              ],
            },
          ],
        }),
      }),
    }) as never;

    await expect(
      service.routeAssistantMessage({
        profileId: 'profile-1',
        botIntegrationId: 'bot-1',
        locale: 'en',
        text: 'I spent 25 PLN on coffee',
        history: [],
        facts: { accountBalances: [], recentTransactions: [] },
        reservationId: 'reservation-1',
        usageContext: {
          workspaceId: 'workspace-1',
          telegramBotUserId: 'user-1',
        },
      }),
    ).resolves.toMatchObject({
      kind: 'RECORD',
      operations: [
        {
          type: 'EXPENSE',
          amount: '25',
          currency: 'PLN',
          description: 'Coffee',
          items: [
            {
              displayName: 'Coffee',
              totalAmount: '25',
              currency: 'PLN',
            },
          ],
        },
      ],
    });
  });
});
