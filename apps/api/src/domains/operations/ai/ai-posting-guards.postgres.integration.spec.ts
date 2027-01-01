import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  AiAdmissionService,
  type AiExecutionRequest,
} from './ai-admission.service';
import { AiModelRegistry } from './ai-model-registry';

const url = process.env.AI_POSTING_GUARDS_TEST_DATABASE_URL;
(url ? describe : describe.skip)('AI Posting guards with PostgreSQL', () => {
  it('serializes paid checks across service instances and enforces the daily channel reservation', async () => {
    const parsed = new URL(url!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname) ||
      !parsed.pathname.startsWith('/ai_posting_guards_qa_')
    )
      throw new Error(
        'A local ai_posting_guards_qa_* scratch database is required',
      );
    const db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: url! }),
    });
    const workspaceId = `guards-${randomUUID()}`;
    const registry = new AiModelRegistry();
    const admission = () =>
      new AiAdmissionService(db as unknown as PrismaService, registry, {
        enabled: true,
        configured: true,
        usageSource: 'LOCAL_UNSYNCED',
      } as never);
    try {
      await db.workspace.create({
        data: { id: workspaceId, name: 'Synthetic guards QA' },
      });
      await db.aiWorkspaceConfig.create({
        data: { workspaceId, enabled: true, aiPostingUnlimited: true },
      });
      for (const category of [
        'TELEGRAM_POSTING_TEXT',
        'TELEGRAM_POSTING_REVIEW',
      ] as const) {
        const config = registry.category(category);
        await db.aiCategoryConfig.create({
          data: {
            workspaceId,
            category,
            modelId: config.modelId,
            enabled: true,
            maxInputTokens: config.maxInputTokens,
            maxOutputTokens: config.maxOutputTokens,
            timeoutMs: config.timeoutMs,
            concurrencyLimit: config.concurrencyLimit,
          },
        });
      }
      const request = (
        category: 'TELEGRAM_POSTING_TEXT' | 'TELEGRAM_POSTING_REVIEW',
        text: string,
        budget: string,
      ): AiExecutionRequest => ({
        userId: 'synthetic',
        workspaceId,
        category,
        mode: 'MANUAL',
        operationId: `${new Date().toISOString().slice(0, 10)}:${randomUUID()}`,
        input: 'synthetic prompt',
        businessObjectId: 'synthetic-channel',
        ...(category === 'TELEGRAM_POSTING_REVIEW'
          ? { postingReview: true, postingReviewText: text }
          : {}),
        aiPosting: {
          channelId: 'synthetic-channel',
          postingMode: 'MANUAL',
          dailyBudget: budget,
        },
      });
      const concurrent = await Promise.allSettled([
        admission().admit(
          request('TELEGRAM_POSTING_REVIEW', 'Synthetic text', '1'),
        ),
        admission().admit(
          request('TELEGRAM_POSTING_REVIEW', 'Synthetic text', '1'),
        ),
      ]);
      expect(
        concurrent.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      expect(
        concurrent.find((result) => result.status === 'rejected'),
      ).toMatchObject({
        reason: { message: 'AI_POSTING_REVIEW_ALREADY_CHECKED' },
      });
      await expect(
        admission().admit(
          request('TELEGRAM_POSTING_REVIEW', 'Synthetic revised text', '1'),
        ),
      ).resolves.toBeDefined();
      await expect(
        admission().admit(request('TELEGRAM_POSTING_TEXT', 'third draft', '0')),
      ).rejects.toThrow('AI_POSTING_CHANNEL_DAILY_BUDGET_EXHAUSTED');
      await db.aiOperation.updateMany({
        where: { workspaceId, reviewTextHash: { not: null } },
        data: {
          createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
          status: 'FAILED',
        },
      });
      await expect(
        admission().admit(
          request('TELEGRAM_POSTING_REVIEW', 'Synthetic text', '1'),
        ),
      ).resolves.toBeDefined();
    } finally {
      await db.workspace.deleteMany({ where: { id: workspaceId } });
      await db.$disconnect();
    }
  });
});
