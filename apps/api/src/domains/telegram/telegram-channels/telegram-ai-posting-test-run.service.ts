import { telegramAiPostingDateRule } from './telegram-ai-posting-date-window';
import { aiPostingCaptionLimit, exceedsAiPostingTextLimit } from './telegram-ai-posting-caption-limit';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { readStoredPostcardLettering, telegramAiPostingPostcardProfile } from './telegram-ai-posting-postcard';
import { validateBotWatermark } from './telegram-ai-posting-bot-watermark';
import {
  BadGatewayException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AI_POSTING_BACKGROUND_RUN_FILTER, AI_POSTING_STALE_RUN_MS, readTelegramAiPostingRunProgress, recoverInterruptedAiPostingRun, serializeTelegramAiPostingRunProgress } from './telegram-ai-posting-progress';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { AiGateway } from '../../operations/ai/ai-gateway';
import { regenerateTestRunText } from './telegram-ai-posting-test-run-regenerate-text';
import { TelegramManagedPostCommandService } from './telegram-managed-post-command.service';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import { TelegramAiPostingImageService } from './telegram-ai-posting-image.service';
import { saveRejectedTelegramAiPostingImage } from './telegram-ai-posting-image-avoidance.store';
import { resolveEditorialDraftClassification } from './telegram-managed-draft-editorial';
import { telegramHtmlToManagedMarkup } from '@api/telegram/shared/markup/telegram-markup';
import {
  telegramAiPostingOperationFromError,
} from './telegram-ai-posting-test-run-errors';
import {
  decodeAiPostingRunPublications,
  encodeAiPostingRunPublications,
} from './telegram-ai-posting-run-data';
import { telegramAiPostingLanguageName } from './telegram-ai-posting-language';
import { telegramAiPostingEditorialStep } from './telegram-ai-posting-editorial-selection';
import { readTelegramAiPostingVisualDirection } from './telegram-ai-posting-visual-direction';
import {
  clearTelegramAiPostingMediaFailure,
  resolveTelegramAiPostingMediaPreference,
} from './telegram-ai-posting-media-preferences';
import {
  addKnownCost,
  writeTelegramAiPostingTestRun,
  type TelegramAiPostingTestRunOperation as Run,
  type TestPublication,
} from './telegram-ai-posting-test-run.store';
type BotWatermarkInput = { index: number; enabled: boolean; size: number; opacity: number; x: number; y: number; glass?: boolean; look?: string };
@Injectable()
export class TelegramAiPostingTestRunService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
    private readonly gateway: AiGateway,
    private readonly posts: TelegramManagedPostCommandService,
    private readonly revisions: TelegramManagedPostRevisionStore,
    private readonly images: TelegramAiPostingImageService,
    private readonly sourceAccess: TelegramSourceAccessService,
  ) {}

  async listRuns(userId: string, channelId: string) {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    const channel = await this.prisma.telegramChannel.findFirst({
      where: { id: channelId, workspaceId },
      select: { id: true },
    });
    if (!channel) throw new NotFoundException('Telegram channel not found');
    const runs = await this.prisma.telegramAiPostingTestRun.findMany({
      where: { workspaceId, telegramChannelId: channelId },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: {
        id: true,
        requestedCount: true,
        settingsVersion: true,
        version: true,
        status: true,
        createdAt: true,
        updatedAt: true,
        publications: true,
        failures: true,
        operations: true,
        feedback: true,
        planningCost: true,
        textCost: true,
        imageCost: true,
        reviewCost: true,
      },
    });
    return Promise.all(runs.map(async (storedRun) => {
      const recovered = await recoverInterruptedAiPostingRun(this.prisma, { workspaceId, telegramChannelId: channelId }, storedRun);
      const run = recovered ? { ...storedRun, ...recovered } : storedRun;
      const decoded = decodeAiPostingRunPublications(run.publications);
      return {
        ...run,
        ...serializeTelegramAiPostingRunProgress(run),
        publications: decoded.publications.map((value) => {
          if (!value || typeof value !== 'object' || Array.isArray(value))
            return value;
          const publication = value as Record<string, unknown>;
          return {
            ...publication,
            text:
              typeof publication.text === 'string'
                ? telegramHtmlToManagedMarkup(publication.text)
                : '',
          };
        }),
        sourceDiagnostics: decoded.sourceDiagnostics,
      };
    }));
  }
  async readRunProgress(userId: string, channelId: string, runId: string) {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    return readTelegramAiPostingRunProgress(this.prisma, { workspaceId, telegramChannelId: channelId }, runId);
  }

  async stopRun(userId: string, channelId: string, runId: string) {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    await this.prisma.telegramAiPostingTestRun.updateMany({
      where: { id: runId, workspaceId, telegramChannelId: channelId,
        status: 'RUNNING', ...AI_POSTING_BACKGROUND_RUN_FILTER },
      data: { status: 'CANCELED', version: { increment: 1 } },
    });
    return this.readRunProgress(userId, channelId, runId);
  }

  async clearHistory(userId: string, channelId: string) {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    const staleRunCutoff = new Date(Date.now() - AI_POSTING_STALE_RUN_MS);
    const result = await this.prisma.telegramAiPostingTestRun.deleteMany({
      where: {
        workspaceId,
        telegramChannelId: channelId,
        OR: [
          { status: { not: 'RUNNING' } },
          { status: 'RUNNING', ...AI_POSTING_BACKGROUND_RUN_FILTER },
          { status: 'RUNNING', updatedAt: { lt: staleRunCutoff } },
        ],
      },
    });
    return { deletedCount: result.count };
  }

  async prepareBotImage(userId: string, channelId: string, runId: string, input: BotWatermarkInput, preview = false) {
    validateBotWatermark(input);
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    const run = await this.prisma.telegramAiPostingTestRun.findFirst({
      where: { id: runId, workspaceId, telegramChannelId: channelId },
      select: { publications: true, telegramChannel: { select: { photoUrl: true } } },
    });
    const post = run && decodeAiPostingRunPublications(run.publications)
      .publications[input.index] as TestPublication | undefined;
    if (!post?.imageUrl) throw new NotFoundException('Publication image not found');
    if (!post.imagePreviewUrl) throw new ConflictException('AI_POSTING_WATERMARK_ORIGINAL_MISSING');
    if (!input.enabled) return { imageUrl: post.imagePreviewUrl };
    const render = preview ? 'renderWatermarkPreview' : 'renderBotWatermark';
    return { imageUrl: await this.images[render](post.imagePreviewUrl, run?.telegramChannel.photoUrl, input) };
  }
  previewWatermark(userId: string, channelId: string, runId: string, input: BotWatermarkInput) {
    return this.prepareBotImage(userId, channelId, runId, input, true);
  }
  async reviewPublication(
    userId: string,
    channelId: string,
    runId: string,
    index: number,
    expectedVersion: number,
    action:
      | 'approve'
      | 'reject'
      | 'edit'
      | 'save'
      | 'regenerate-text'
      | 'regenerate-image',
    value?: string,
    /** The run that generates the publication saves it itself, before the others are ready. */
    duringRun = false,
  ) {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    const run = await this.prisma.telegramAiPostingTestRun.findFirst({
      where: { id: runId, workspaceId, telegramChannelId: channelId },
    });
    if (!run) throw new NotFoundException('AI Posting test run not found');
    if (run.version !== expectedVersion || (run.status === 'RUNNING' && !duringRun))
      throw new ConflictException('AI_POSTING_TEST_RUN_CHANGED');
    const decoded = decodeAiPostingRunPublications(run.publications);
    const publications = decoded.publications.map((value) => {
      if (!value || typeof value !== 'object' || Array.isArray(value))
        return value as TestPublication;
      const publication = value as Record<string, unknown>;
      return {
        ...publication,
        text: typeof publication.text === 'string'
          ? telegramHtmlToManagedMarkup(publication.text) : '',
      } as TestPublication;
    });
    const { sourceDiagnostics } = decoded;
    const item = publications[index];
    if (!item) throw new NotFoundException('AI Posting publication not found');
    if (item.savedPostId || item.status === 'SAVED_DRAFT')
      throw new ConflictException('AI_POSTING_PUBLICATION_ALREADY_SAVED');
    const [capabilities, settings] = await Promise.all([
      this.sourceAccess.publishingCapabilitiesForChannel(workspaceId, channelId),
      this.prisma.telegramAiPostingSettings.findFirst({ where: { workspaceId, telegramChannelId: channelId }, select: { configuration: true } }),
    ]);
    const config = settings?.configuration as { autopilotScheduleViaBot?: boolean } | null;
    const imageTextLimit = aiPostingCaptionLimit(capabilities, config?.autopilotScheduleViaBot === true);
    const textLimit = item.imageUrl ? imageTextLimit : 4096;
    if ((action === 'approve' || action === 'save') && (!item.imageUrl || (item.mediaReadiness && item.mediaReadiness !== 'READY')))
      throw new ConflictException('AI_POSTING_IMAGE_REQUIRED');
    if (action === 'regenerate-text') {
      return regenerateTestRunText(
        { prisma: this.prisma, gateway: this.gateway },
        { userId, workspaceId, channelId, index, expectedVersion, value, textLimit, run, item, publications, sourceDiagnostics },
      );
    }
    if (action === 'regenerate-image') {
      const settings = await this.prisma.telegramAiPostingSettings.findFirst({
        where: { workspaceId, telegramChannelId: channelId },
        select: {
          id: true,
          configuration: true,
          configurationVersion: true,
          aiDailyBudget: true,
          aiDailyBudgetEnabled: true,
          aiMonthlyBudget: true,
          telegramChannel: {
            select: { photoUrl: true, username: true, title: true },
          },
        },
      });
      if (!settings)
        throw new NotFoundException('AI_POSTING_SETTINGS_REQUIRED');
      const config = settings.configuration as Record<string, unknown>;
      const lengthId = item.editorialMetadata?.length?.id;
      const visualStep = lengthId ? telegramAiPostingEditorialStep(config, index, lengthId) : undefined;
      const configuredVisualDirection = readTelegramAiPostingVisualDirection(visualStep?.visualDirection);
      const priorAvoidances = Array.isArray(config.imageAvoidances)
        ? config.imageAvoidances.filter(
            (value): value is string =>
              typeof value === 'string' && Boolean(value.trim()),
          )
        : [];
      const rejectedDirection =
        item.imageUrl && typeof item.imagePrompt === 'string'
          ? item.imagePrompt.trim().slice(0, 500)
          : '';
      const nextAvoidances = rejectedDirection
        ? [
            ...priorAvoidances.filter((value) => value !== rejectedDirection),
            rejectedDirection,
          ].slice(-10)
        : priorAvoidances;
      const avoidancesChanged =
        nextAvoidances.some(
          (value, index) => value !== priorAvoidances[index],
        ) || nextAvoidances.length !== priorAvoidances.length;
      if (avoidancesChanged) {
        const updatedConfiguration = {
          ...config,
          imageAvoidances: nextAvoidances,
        };
        const saved = await this.prisma.$transaction((tx) =>
          saveRejectedTelegramAiPostingImage(tx, {
            settingsId: settings.id,
            workspaceId,
            channelId,
            expectedVersion: settings.configurationVersion,
            configuration: updatedConfiguration,
          }),
        );
        if (!saved) throw new ConflictException('AI_POSTING_SETTINGS_CHANGED');
      }
      if (exceedsAiPostingTextLimit(item.text, imageTextLimit))
        throw new ConflictException('AI_POSTING_TELEGRAM_LENGTH_WITH_IMAGE');
      const preference = resolveTelegramAiPostingMediaPreference(config, item);
      let resolved: Awaited<ReturnType<TelegramAiPostingImageService['resolve']>>;
      try {
        resolved = await this.images.resolve({
          userId,
          workspaceId,
          channelId,
          topic: item.topic,
          language: telegramAiPostingLanguageName(typeof config.language === 'string' ? config.language : undefined),
          postcard: readStoredPostcardLettering(settings.telegramChannel?.title, item, index, Boolean(preference?.generationDescription)),
          publicationText: item.text.slice(0, 950),
          imageMode: config.imageMode === 'ai' && Boolean(telegramAiPostingPostcardProfile(settings.telegramChannel?.title)) ? 'ai' : preference?.purpose === 'SEARCH' && item.editorialMetadata?.sphere ? 'found' : item.mediaMode ?? (!item.imageUrl && item.mediaReadiness === 'MISSING' && config.imageMode === 'hybrid'
            ? 'found'
            : config.imageMode === 'hybrid' || config.imageMode === 'found' ? config.imageMode : 'ai'),
          imageSearchSources: config.imageSearchSources ?? [],
          searchPageOffset: typeof value === 'string' && value.trim() ? 0 : item.mediaSearch?.nextPageOffset,
          fallbackToGeneration: true,
          usePhotoDirectory: false,
          referenceImageUrls: preference?.references ?? [],
          visualDirection: configuredVisualDirection ??
            (typeof value === 'string' && value.trim() ? undefined : readTelegramAiPostingVisualDirection(item.visualDirection)),
          requireVisualConnection: Boolean(configuredVisualDirection),
          preferencePurpose: preference?.purpose,
          visualPreference: preference?.description || preference?.name,
          generationDescription: preference?.generationDescription,
          revisionDirection: typeof value === 'string' ? value.trim().slice(0, 500) : undefined,
          searchDescription: preference?.searchDescription,
          evergreenRule: item.dateWindow && telegramAiPostingDateRule(item.dateWindow).image,
          searchQuery: [typeof value === 'string' ? value.trim().slice(0, 180) : '', item.imageSearchQuery || [item.topic, preference?.name].filter(Boolean).join(' ')].filter(Boolean).join(', '),
          channelAvatarUrl: settings.telegramChannel?.photoUrl,
          channelUsername: settings.telegramChannel?.username,
          channelTitle: settings.telegramChannel?.title,
          imageCandidates: [],
          prompt: [
            preference?.generationDescription ? item.imagePrompt.split(/\.?\s*Visual preference:/u, 1)[0] : item.imagePrompt,
            nextAvoidances.length
              ? `Avoid similar compositions and visual directions: ${nextAvoidances.slice(-5).join('; ')}`
              : '',
          ]
            .filter(Boolean)
            .join('. '),
          watermarkChannelAvatar: config.useChannelAvatarInMedia === true,
          watermarkSizePercent: Number(config.channelAvatarWatermarkSize) || 12,
          watermarkX: Number(config.channelAvatarWatermarkX ?? 100),
          watermarkY: Number(config.channelAvatarWatermarkY ?? 100),
          watermarkOpacityPercent: Number(config.channelAvatarWatermarkOpacity) || 100,
          watermarkGlass: config.channelAvatarWatermarkGlass !== false,
          watermarkLook: String(config.channelAvatarWatermarkLook ?? 'auto'),
          mode: 'MANUAL',
          aiPosting: {
            channelId,
            testRunId: run.id,
            publicationIndex: index,
            attempt: Math.max(0, ...item.operations
              .filter((operation) => operation.stage === 'image')
              .map((operation) => operation.attempt)) + 1,
            postingMode: 'MANUAL',
            dailyBudget: settings.aiDailyBudgetEnabled ? settings.aiDailyBudget?.toString() ?? null : null,
            monthlyBudget: settings.aiMonthlyBudget?.toString() ?? null,
          },
        });
      } catch (error) {
        const failedOperation = telegramAiPostingOperationFromError<Run>(error);
        if (failedOperation) {
          const operations = run.operations as unknown as Run[];
          operations.push(failedOperation);
          item.operations.push(failedOperation);
          item.costs.image = addKnownCost(
            item.costs.image,
            failedOperation.actualCost,
            failedOperation.pricingStatus,
          );
          await writeTelegramAiPostingTestRun(
            this.prisma,
            run.id,
            workspaceId,
            expectedVersion,
            publications,
            operations,
            'PARTIAL',
            sourceDiagnostics,
          );
        }
        throw error;
      }
      const operations = run.operations as unknown as Run[];
      if (resolved.mediaSearch) {
        item.mediaSearch = {
          ...resolved.mediaSearch,
          rounds: [...(item.mediaSearch?.rounds ?? []), ...resolved.mediaSearch.rounds].slice(-9),
        };
      }
      for (const operation of [...(resolved.searchOperations ?? []), resolved.operation]) {
        if (!operation) continue;
        operations.push({ ...operation, publicationIndex: item.publicationIndex ?? index });
        item.operations.push(operation);
        item.costs.image = addKnownCost(
          item.costs.image,
          operation.actualCost,
          operation.pricingStatus,
        );
      }
      if (resolved.costUnknown) {
        item.imageCostUnknown = true;
        item.costs.image = null;
      }
      if (!resolved.image) {
        item.mediaReadiness = item.imageUrl
          ? 'READY'
          : (resolved.readiness ?? 'FAILED');
        item.mediaFailureCode =
          resolved.failureCode ?? 'AI_POSTING_IMAGE_REGENERATION_FAILED';
        await writeTelegramAiPostingTestRun(
          this.prisma,
          run.id,
          workspaceId,
          expectedVersion,
          publications,
          operations,
          'PARTIAL',
          sourceDiagnostics,
        );
        if (resolved.readiness === 'MISSING')
          return { ...run, version: expectedVersion + 1, publications, status: 'PARTIAL', sourceDiagnostics };
        throw new BadGatewayException(item.mediaFailureCode);
      }
      if (preference)
        item.mediaPreference = { id: preference.id, name: preference.name };
      if (item.imageUrl !== resolved.image.url) delete item.cardWish;
      item.imageUrl = resolved.image.url;
      item.imageSourceId = resolved.image.sourceId;
      item.imageFingerprint = resolved.image.fingerprint ?? null;
      item.imageVisualFingerprint = resolved.image.visualFingerprint ?? null;
      item.imageOriginalUrl = resolved.image.originalUrl ?? null;
      item.imagePreviewUrl = resolved.image.previewUrl ?? null;
      item.mediaReadiness = 'READY';
      delete item.mediaFailureCode;
      item.status = 'PENDING';
      item.rejectionReason = null;
      const failures = clearTelegramAiPostingMediaFailure(
        run.failures,
        item.topic,
      );
      await writeTelegramAiPostingTestRun(
        this.prisma,
        run.id,
        workspaceId,
        expectedVersion,
        publications,
        operations,
        failures.length ||
          publications.some((post) => post.mediaReadiness !== 'READY')
          ? 'PARTIAL'
          : 'COMPLETED',
        sourceDiagnostics,
        failures,
      );
      return {
        ...run,
        version: expectedVersion + 1,
        publications,
        failures,
        status:
          failures.length ||
          publications.some((post) => post.mediaReadiness !== 'READY')
            ? 'PARTIAL'
            : 'COMPLETED',
        sourceDiagnostics,
      };
    }
    if (action === 'reject' && !value?.trim())
      throw new ConflictException('AI_POSTING_REJECTION_REASON_REQUIRED');
    if (action === 'edit') {
      if (!value?.trim() || exceedsAiPostingTextLimit(value, textLimit))
        throw new ConflictException('AI_POSTING_EDIT_TEXT_INVALID');
      item.text = value;
      item.status = 'EDITED';
      item.ownerEdited = true;
      item.rejectionReason = null;
    } else if (action === 'approve') {
      if (item.status === 'REJECTED')
        throw new ConflictException('AI_POSTING_REJECTED_CONTENT_MUST_CHANGE');
      if (!item.text.trim() || exceedsAiPostingTextLimit(item.text, textLimit))
        throw new ConflictException('AI_POSTING_EDIT_TEXT_INVALID');
      item.status = 'APPROVED';
      item.rejectionReason = null;
    } else if (action === 'reject') {
      item.status = 'REJECTED';
      item.rejectionReason = value!.trim().slice(0, 1000);
    } else {
      if (item.status !== 'APPROVED')
        throw new ConflictException('AI_POSTING_APPROVAL_REQUIRED');
      if (value !== undefined && value !== item.text)
        throw new ConflictException('AI_POSTING_APPROVED_CONTENT_CHANGED');
      if (!item.text.trim() || exceedsAiPostingTextLimit(item.text, textLimit))
        throw new ConflictException('AI_POSTING_EDIT_TEXT_INVALID');
      const prepared = await this.posts.prepareManagedPostCreate(
        userId,
        channelId,
        {
          title: item.title,
          text: item.text,
          imageUrls: item.imageUrl ? [item.imageUrl] : [],
        },
      );
      const result = await this.prisma.$transaction(async (tx) => {
        const claim = await tx.telegramAiPostingTestRun.updateMany({
          where: { id: run.id, workspaceId, version: expectedVersion },
          data: { version: { increment: 1 } },
        });
        if (!claim.count)
          throw new ConflictException('AI_POSTING_TEST_RUN_CHANGED');
        const sphereId = item.editorialMetadata?.sphere?.id;
        const rubricId = item.editorialMetadata?.rubric?.id;
        const classification =
          sphereId && rubricId
            ? await resolveEditorialDraftClassification(
                tx,
                { workspaceId, telegramChannelId: channelId },
                {
                  sphereId,
                  rubricId,
                  lengthId: item.editorialMetadata?.length?.id,
                },
              )
            : null;
        const post = await this.posts.createManagedPostRecord(tx, {
          ...prepared,
          aiPostingReviewStatus: 'APPROVED',
          aiPostingApprovedWithoutEdits: !item.ownerEdited,
          aiPostingRecheckRequired: false,
          ...classification,
          imageUrls: item.imageUrl ? [item.imageUrl] : [],
          mediaItems: item.imageUrl ? [{ kind: 'PHOTO', url: item.imageUrl }] : [],
        });
        await tx.aiOperation.updateMany({
          where: {
            workspaceId,
            aiPostingTestRunId: run.id,
            aiPostingPublicationIndex: item.publicationIndex ?? index,
          },
          data: { aiPostingManagedPostId: post.id },
        });
        await this.revisions.createManagedPostRevision(
          tx,
          post,
          'created',
          userId,
        );
        const costs = item.costs;
        await tx.telegramAiPostingGeneration.create({
          data: {
            workspaceId,
            telegramChannelId: channelId,
            managedPostId: post.id,
            settingsVersion: run.settingsVersion,
            attempts: item.operations.filter((op) => op.stage !== 'planning').length,
            ideaSources: item.ideaSources as Prisma.InputJsonArray,
            modelUsage: {
              operations: item.operations,
              format: item.format,
              category: item.category,
              editorialMetadata: item.editorialMetadata ?? null,
              ...(item.dateWindow ? { dateWindow: item.dateWindow } : {}),
              ...(item.cardWish && item.imageUrl ? { cardWish: item.cardWish, cardWishImageUrl: item.imageUrl, cardCaption: post.text } : {}),
            },
            planningCost: costs.planning,
            textCost: costs.text,
            imageCost: costs.image,
            reviewCost: costs.review,
          },
        });
        item.savedPostId = post.id;
        item.status = 'SAVED_DRAFT';
        const saved = await tx.telegramAiPostingTestRun.updateMany({
          where: { id: run.id, workspaceId, version: expectedVersion + 1 },
          data: {
            publications: encodeAiPostingRunPublications(
              publications,
              sourceDiagnostics,
            ),
            version: { increment: 1 },
          },
        });
        if (!saved.count)
          throw new ConflictException('AI_POSTING_TEST_RUN_CHANGED');
        return post;
      });
      if (!result.id) throw new ConflictException('AI_POSTING_SAVE_FAILED');
      return {
        ...run,
        version: expectedVersion + 2,
        publications,
        sourceDiagnostics,
      };
    }
    const changed = await this.prisma.telegramAiPostingTestRun.updateMany({
      where: { id: run.id, workspaceId, version: expectedVersion },
      data: {
        publications: encodeAiPostingRunPublications(
          publications,
          sourceDiagnostics,
        ),
        version: { increment: 1 },
      },
    });
    if (!changed.count)
      throw new ConflictException('AI_POSTING_TEST_RUN_CHANGED');
    return {
      ...run,
      version: expectedVersion + 1,
      publications,
      sourceDiagnostics,
    };
  }
}
