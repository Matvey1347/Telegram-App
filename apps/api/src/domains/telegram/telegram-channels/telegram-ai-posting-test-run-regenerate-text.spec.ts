import { BadGatewayException } from '@nestjs/common';
import { regenerateTestRunText } from './telegram-ai-posting-test-run-regenerate-text';

const operation = (category: string) => ({
  operationId: `op-${category}`,
  category,
  model: 'm',
  status: 'SUCCEEDED',
  actualCost: '0.01',
  pricingStatus: 'KNOWN',
  inputTokens: 1,
  outputTokens: 1,
});

function setup(
  textResult: unknown,
  reviewResult: unknown = { reply: '{"approved":true}' },
) {
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const prisma = {
    telegramAiPostingSettings: {
      findFirst: jest.fn().mockResolvedValue({
        configuration: { language: 'English' },
        aiDailyBudget: null,
        aiMonthlyBudget: null,
      }),
    },
    telegramChannel: { findFirst: jest.fn().mockResolvedValue({ title: 'Channel', username: 'channel', description: null, inviteLink: null, defaultInviteLink: null, publicInviteLink: null, presentationIcon: null }) },
    telegramAiPostingTestRun: { updateMany },
    telegramAiPostingLanguage: { findFirst: jest.fn().mockResolvedValue(null) },
  };
  const gateway = {
    execute: jest
      .fn()
      .mockResolvedValueOnce({
        operation: operation('TELEGRAM_POSTING_TEXT'),
        result: textResult,
      })
      .mockResolvedValueOnce({
        operation: operation('TELEGRAM_POSTING_REVIEW'),
        result: reviewResult,
      }),
  };
  const item: any = {
    topic: 't',
    title: 'old',
    text: 'old text',
    imagePrompt: 'p',
    imageUrl: 'u',
    imageSourceId: null,
    operations: [],
    costs: { text: '0', review: '0' },
  };
  const ctx: any = {
    userId: 'u1',
    workspaceId: 'w1',
    channelId: 'c1',
    index: 0,
    expectedVersion: 3,
    textLimit: 1024,
    value: 'shorter',
    run: { id: 'r1', failures: [], operations: [] },
    item,
    publications: [item],
    sourceDiagnostics: undefined,
  };
  return { prisma, gateway, ctx, item, updateMany };
}

describe('regenerateTestRunText', () => {
  it('rewrites the text, reviews it and bumps the run version', async () => {
    const { prisma, gateway, ctx, item, updateMany } = setup({
      title: ' New ',
      text: 'new text',
    });
    const result = await regenerateTestRunText({ prisma, gateway } as any, ctx);
    expect(item.title).toBe('New');
    expect(item.operations.map((o: any) => o.stage)).toEqual([
      'text',
      'review',
    ]);
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(result.version).toBe(4);
    expect(result.status).toBe('COMPLETED');
  });

  it('uses the channel limit and identifies the revised text for paid review', async () => {
    const { prisma, gateway, ctx } = setup({ title: 'New', text: 'new text' });
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({ configuration: { language: 'English' }, aiDailyBudget: '0.25', aiDailyBudgetEnabled: true, aiMonthlyBudget: null });
    await regenerateTestRunText({ prisma, gateway } as any, ctx);
    expect(gateway.execute.mock.calls[0][0].aiPosting.dailyBudget).toBe('0.25');
    expect(gateway.execute.mock.calls[1][0]).toMatchObject({ postingReviewText: 'new text', aiPosting: { dailyBudget: '0.25' } });
  });

  it.each(['start', 'end', 'ending_inline'])('reviews the authored body without the configured ending or hashtags (%s)', async (hashtags) => {
    const { prisma, gateway, ctx, item } = setup({ title: 'New', text: 'new text #topic' });
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({ configuration: { language: 'English', ending: 'Channel signature', hashtags }, aiDailyBudget: null, aiMonthlyBudget: null });
    await regenerateTestRunText({ prisma, gateway } as any, ctx);
    expect(item.text).toContain('Channel signature');
    expect(gateway.execute.mock.calls[1][0].postingReviewText).toBe('new text');
    expect(gateway.execute.mock.calls[1][0].input).toContain('Text: new text');
  });

  it('removes a repeated signature followed by a hashtag from review text', async () => {
    const { prisma, gateway, ctx } = setup({ title: 'New', text: 'new text\n\nChannel signature #topic' });
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({ configuration: { language: 'English', ending: 'Channel signature', hashtags: 'ending_inline' }, aiDailyBudget: null, aiMonthlyBudget: null });
    await regenerateTestRunText({ prisma, gateway } as any, ctx);
    expect(gateway.execute.mock.calls[1][0].postingReviewText).toBe('new text');
  });

  it.each([
    ['Channel signature', 'new text\n\nChannel signature | #topic'],
    ['', 'new text\n\n📣  [Channel](https://t.me/channel) | #topic'],
  ])('reviews only the body when the inline ending is %p', async (ending, text) => {
    const { prisma, gateway, ctx } = setup({ title: 'New', text });
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({ configuration: { language: 'English', ending, hashtags: 'ending_inline' }, aiDailyBudget: null, aiMonthlyBudget: null });
    await regenerateTestRunText({ prisma, gateway } as any, ctx);
    expect(gateway.execute.mock.calls[1][0].postingReviewText).toBe('new text');
  });

  it('saves PARTIAL and throws when the rewrite is invalid', async () => {
    const { prisma, gateway, ctx, updateMany } = setup({
      title: 'x',
      text: '   ',
    });
    await expect(
      regenerateTestRunText({ prisma, gateway } as any, ctx),
    ).rejects.toThrow(BadGatewayException);
    expect(updateMany.mock.calls[0][0].data.status).toBe('PARTIAL');
  });
});
