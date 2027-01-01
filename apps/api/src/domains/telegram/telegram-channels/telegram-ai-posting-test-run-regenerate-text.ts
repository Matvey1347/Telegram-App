import { BadGatewayException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { AiGateway } from '../../operations/ai/ai-gateway';
import {
  applyTelegramAiPostingTestRunFormatting,
  preserveTelegramAiPostingReferences,
} from './telegram-ai-posting-test-run-format';
import { parseTelegramAiPostingJson } from './telegram-ai-posting-test-run-errors';
import { resolveTelegramAiPostingLanguage } from './telegram-ai-posting-language';
import { publicationEmojiInstruction } from './telegram-ai-posting-prompts';
import { exceedsAiPostingTextLimit } from './telegram-ai-posting-caption-limit';
import { renderTelegramAiPostingText } from './telegram-ai-posting-render';
import { channelPostEnding } from './telegram-managed-post-ending';
import { normalizeChannelAvatarEmojiAlt } from './channel-avatar-emoji-alt';
import {
  addKnownCost,
  writeTelegramAiPostingTestRun,
  type TelegramAiPostingTestRunOperation as Run,
  type TestPublication,
} from './telegram-ai-posting-test-run.store';

export type RegenerateTestRunTextContext = {
  userId: string;
  workspaceId: string;
  channelId: string;
  index: number;
  expectedVersion: number;
  value?: string;
  textLimit: number;
  run: { id: string; failures: unknown; operations: unknown } & Record<
    string,
    unknown
  >;
  item: TestPublication;
  publications: TestPublication[];
  sourceDiagnostics: Parameters<typeof writeTelegramAiPostingTestRun>[7];
};

/** Rewrites one test-run publication text and re-reviews it; moved out of the review service unchanged. */
export async function regenerateTestRunText(
  deps: { prisma: PrismaService; gateway: AiGateway },
  ctx: RegenerateTestRunTextContext,
) {
  const {
    userId,
    workspaceId,
    channelId,
    index,
    expectedVersion,
    value,
    textLimit,
    run,
    item,
    publications,
    sourceDiagnostics,
  } = ctx;
  const settings = await deps.prisma.telegramAiPostingSettings.findFirst({
    where: { workspaceId, telegramChannelId: channelId },
    select: {
      configuration: true,
      aiDailyBudget: true,
      aiDailyBudgetEnabled: true,
      aiMonthlyBudget: true,
    },
  });
  if (!settings) throw new NotFoundException('AI_POSTING_SETTINGS_REQUIRED');
  const config = settings.configuration as Record<string, any>;
  const language =
    (await resolveTelegramAiPostingLanguage(deps.prisma, {
      workspaceId,
      channelId,
      configuredLanguage: config.language as string | undefined,
    })) || 'English';
  const runs = run.operations as Run[];
  const textAttempt =
    item.operations.filter((operation) => operation.stage === 'text').length +
    1;
  const prompt = `Return the complete revised publication as structured fields title, text and imagePrompt. The title and text must be nonempty. Rewrite this Telegram publication according to the user's current channel rules. The reader-facing title and text must be exclusively in ${language}. ${publicationEmojiInstruction(config)} Topic: ${item.topic}. Rules: ${JSON.stringify(config).slice(0, 8000)}. User feedback: ${value?.slice(0, 1000) ?? 'Improve clarity and distinctiveness'}. Existing text: ${item.text}`;
  const result = await deps.gateway.execute({
    userId,
    workspaceId,
    category: 'TELEGRAM_POSTING_TEXT',
    revisionDraft: true,
    operationId: `${new Date().toISOString().slice(0, 10)}:${randomUUID()}`,
    mode: 'MANUAL',
    input: prompt,
    businessObjectId: channelId,
    aiPosting: {
      channelId,
      testRunId: run.id,
      publicationIndex: index,
      attempt: textAttempt,
      postingMode: 'MANUAL',
      dailyBudget: settings.aiDailyBudgetEnabled ? settings.aiDailyBudget?.toString() ?? null : null,
      monthlyBudget: settings.aiMonthlyBudget?.toString() ?? null,
    },
  });
  const operation: Run = {
    stage: 'text',
    attempt: textAttempt,
    operationId: result.operation.operationId,
    category: result.operation.category,
    model: result.operation.model,
    provider: result.operation.provider,
    status: result.operation.status,
    actualCost: result.operation.actualCost,
    pricingStatus: result.operation.pricingStatus,
    inputTokens: result.operation.inputTokens,
    outputTokens: result.operation.outputTokens,
  };
  runs.push(operation);
  if (
    result.operation.status !== 'SUCCEEDED' ||
    !result.result ||
    typeof result.result !== 'object'
  ) {
    item.operations.push(operation);
    await writeTelegramAiPostingTestRun(
      deps.prisma,
      run.id,
      workspaceId,
      expectedVersion,
      publications,
      runs,
      'PARTIAL',
      sourceDiagnostics,
    );
    throw new BadGatewayException('AI_POSTING_TEXT_REGENERATION_FAILED');
  }
  const rewritten =
    'text' in result.result
      ? (result.result as {
          title?: unknown;
          text?: unknown;
          imagePrompt?: unknown;
        })
      : parseTelegramAiPostingJson(
          (result.result as { reply?: string }).reply ?? '',
        );
  if (
    !rewritten ||
    typeof rewritten.title !== 'string' ||
    typeof rewritten.text !== 'string' ||
    !rewritten.text.trim()
  ) {
    item.operations.push(operation);
    await writeTelegramAiPostingTestRun(
      deps.prisma,
      run.id,
      workspaceId,
      expectedVersion,
      publications,
      runs,
      'PARTIAL',
      sourceDiagnostics,
    );
    throw new BadGatewayException('AI_POSTING_TEXT_REGENERATION_INVALID');
  }
  item.title = rewritten.title.trim();
  const channel = !String(config.ending ?? '').trim() ? await deps.prisma.telegramChannel.findFirst({
    where: { id: channelId, workspaceId },
    select: { title: true, username: true, description: true, inviteLink: true,
      defaultInviteLink: { select: { url: true, isRevoked: true } },
      publicInviteLink: { select: { url: true, isRevoked: true } }, presentationIcon: true },
  }) : null;
  const effectiveConfig = {
    ...config,
    ending: await normalizeChannelAvatarEmojiAlt(deps.prisma, channelPostEnding(config.ending, channel)),
  };
  const revisedText = preserveTelegramAiPostingReferences(
    rewritten.text,
    item.text,
    effectiveConfig,
    value,
  );
  const reviewText = renderTelegramAiPostingText(revisedText, {
    ...effectiveConfig,
    articleFormat: true,
    omitEnding: true,
    hashtags: 'disabled',
  });
  item.text = applyTelegramAiPostingTestRunFormatting(revisedText, effectiveConfig);
  if (exceedsAiPostingTextLimit(item.text, textLimit))
    throw new BadGatewayException('AI_POSTING_TELEGRAM_LENGTH');
  if (typeof rewritten.imagePrompt === 'string')
    item.imagePrompt = rewritten.imagePrompt;
  item.status = 'PENDING';
  item.rejectionReason = null;
  const reviewAttempt =
    item.operations.filter((operation) => operation.stage === 'review').length +
    1;
  const reviewResult = await deps.gateway.execute({
    userId,
    workspaceId,
    category: 'TELEGRAM_POSTING_REVIEW',
    simple: true,
    postingReviewText: reviewText,
    operationId: `${new Date().toISOString().slice(0, 10)}:${randomUUID()}`,
    mode: 'MANUAL',
    input: `Return only JSON {"approved":boolean,"reasons":string[]}. Review this text for Telegram length, duplication and configured editorial rules. Rules: ${JSON.stringify(config).slice(0, 5000)}. Text: ${reviewText}`,
    businessObjectId: channelId,
    aiPosting: {
      channelId,
      testRunId: run.id,
      publicationIndex: index,
      attempt: reviewAttempt,
      postingMode: 'MANUAL',
      dailyBudget: settings.aiDailyBudgetEnabled ? settings.aiDailyBudget?.toString() ?? null : null,
      monthlyBudget: settings.aiMonthlyBudget?.toString() ?? null,
    },
  });
  const reviewOperation: Run = {
    stage: 'review',
    attempt: reviewAttempt,
    operationId: reviewResult.operation.operationId,
    category: reviewResult.operation.category,
    model: reviewResult.operation.model,
    status: reviewResult.operation.status,
    actualCost: reviewResult.operation.actualCost,
    pricingStatus: reviewResult.operation.pricingStatus,
    inputTokens: reviewResult.operation.inputTokens,
    outputTokens: reviewResult.operation.outputTokens,
  };
  runs.push(reviewOperation);
  if (
    reviewResult.operation.status !== 'SUCCEEDED' ||
    !reviewResult.result ||
    typeof reviewResult.result !== 'object'
  ) {
    item.operations.push(operation, reviewOperation);
    await writeTelegramAiPostingTestRun(
      deps.prisma,
      run.id,
      workspaceId,
      expectedVersion,
      publications,
      runs,
      'PARTIAL',
      sourceDiagnostics,
    );
    throw new BadGatewayException('AI_POSTING_REVIEW_REGENERATION_FAILED');
  }
  const verdict = parseTelegramAiPostingJson(
    (reviewResult.result as { reply?: string }).reply ?? '',
  );
  if (!verdict || verdict.approved !== true) {
    item.operations.push(operation, reviewOperation);
    await writeTelegramAiPostingTestRun(
      deps.prisma,
      run.id,
      workspaceId,
      expectedVersion,
      publications,
      runs,
      'PARTIAL',
      sourceDiagnostics,
    );
    throw new BadGatewayException('AI_POSTING_REVIEW_REGENERATION_REJECTED');
  }
  item.operations.push(operation, reviewOperation);
  item.status = 'PENDING';
  item.costs.text = addKnownCost(
    item.costs.text,
    result.operation.actualCost,
    result.operation.pricingStatus,
  );
  item.costs.review = addKnownCost(
    item.costs.review,
    reviewResult.operation.actualCost,
    reviewResult.operation.pricingStatus,
  );
  await writeTelegramAiPostingTestRun(
    deps.prisma,
    run.id,
    workspaceId,
    expectedVersion,
    publications,
    runs,
    (Array.isArray(run.failures) && run.failures.length) ||
      publications.some(
        (post) =>
          (post.mediaReadiness ?? (post.imageUrl ? 'READY' : 'MISSING')) !==
          'READY',
      )
      ? 'PARTIAL'
      : 'COMPLETED',
    sourceDiagnostics,
  );
  return {
    ...run,
    status:
      (Array.isArray(run.failures) && run.failures.length) ||
      publications.some(
        (post) =>
          (post.mediaReadiness ?? (post.imageUrl ? 'READY' : 'MISSING')) !==
          'READY',
      )
        ? 'PARTIAL'
        : 'COMPLETED',
    version: expectedVersion + 1,
    publications,
    sourceDiagnostics,
  };
}
