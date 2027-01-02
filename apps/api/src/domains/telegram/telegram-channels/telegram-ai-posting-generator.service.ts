import { aiPostingCaptionLimit } from './telegram-ai-posting-caption-limit';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { normalizeChannelAvatarEmojiAlt } from './channel-avatar-emoji-alt';
import { channelPostEnding } from './telegram-managed-post-ending';
import { dispatchOrdinaryAutopilotRequest } from './telegram-ai-posting-dispatch';
import { telegramAiPostingEvergreenRule, usesAutopilotEvergreen } from './telegram-ai-posting-evergreen';
import { holidayTopic, isHolidayWindow, telegramAiPostingSeasonPlanRule, type TelegramAiPostingDateWindow } from './telegram-ai-posting-date-window';
import { telegramAiPostingSphereSources } from './telegram-ai-posting-sphere-sources';
import { HOLIDAY_POSTCARD_RUBRIC, upcomingPostcardOccasions } from './telegram-ai-posting-postcard-calendar';
import { normalizeTelegramAiPostingWatermarkLook } from './telegram-ai-posting-glass-emblem';
import { telegramAiPostingPostcardProfile } from './telegram-ai-posting-postcard';
import {
  BadGatewayException, ConflictException, Injectable,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { AiGateway } from '../../operations/ai/ai-gateway';
import { TelegramAiPostingImageService } from './telegram-ai-posting-image.service';
import { TelegramChannelAiPlanningContextService } from './telegram-channel-ai-planning-context.service';
import { TelegramAiPostingSourceService } from './telegram-ai-posting-source.service';
import {
  decodeAiPostingRunPublications,
  encodeAiPostingRunPublications,
} from './telegram-ai-posting-run-data';
import {
  detectTelegramAiPostingLanguage,
  telegramAiPostingLanguageName,
  resolveTelegramAiPostingLanguage,
} from './telegram-ai-posting-language';
import { generateTelegramAiPostingDraft } from './telegram-ai-posting-draft-generator';
import { createTelegramAiPostingInvocation, telegramAiPostingBatchExecutor } from './telegram-ai-posting-generation-invoke';
import { telegramAiPostingMediaPreferences, createTelegramAiPostingMediaRunState } from './telegram-ai-posting-media-preferences';
import { readTelegramAiPostingLearningBlock } from './telegram-ai-posting-learning-read';
import { usesAutopilotStockOnly } from './telegram-ai-posting-autopilot-policy';
import { createTelegramAiPostingProgress, TelegramAiPostingRunStopped, type TelegramAiPostingProgress } from './telegram-ai-posting-progress';

import {
  type TelegramAiPostingRunOperation as Run,
  telegramAiPostingRunCosts,
  telegramAiPostingGenerationErrorCode,
  telegramAiPostingGenerationFailures,
  telegramAiPostingGenerationErrorReasons,
  telegramAiPostingSourceDiagnosticsFromError,
} from './telegram-ai-posting-generation-outcome';
import { restoreTelegramAiPostingEditorialSelection, telegramAiPostingChronologicalUses, telegramAiPostingEditorialSelection, telegramAiPostingEditorialStep, type TelegramAiPostingEditorialAssignment } from './telegram-ai-posting-editorial-selection';
import {
  telegramAiPostingPlanningContextText,
  telegramAiPostingPlanPrompt,
  parseTelegramAiPostingTopics,
  telegramAiPostingPlanRetryInstruction,
  readTelegramAiPostingPlannedForms,
} from './telegram-ai-posting-topic-plan';
import { telegramAiPostingOperationFromError } from './telegram-ai-posting-test-run-errors';
import { MAX_TELEGRAM_AI_POSTING_BATCH_SIZE } from '@telegram-system/shared';
import {
  assertTelegramAiPostingRunActive, claimTelegramAiPostingRetrySlot, createTelegramAiPostingGenerationRun, readTelegramAiPostingGenerationSettings,
  settleTelegramAiPostingRetrySlot, trackTelegramAiPostingReadySaves, type TelegramAiPostingReadySaver, type TelegramAiPostingRetrySlot,
} from './telegram-ai-posting-generation-store';
import { readTelegramAiPostingRepeatGuard } from './telegram-ai-posting-repeat-guard';
import { readAiPostingEditorialHistory } from './telegram-ai-posting-editorial-history';
import { readTelegramAiPostingVisualDirection, telegramAiPostingVisualDirection, telegramAiPostingVisualMotif } from './telegram-ai-posting-visual-direction';
import { telegramAiPostingHybridMediaMode } from './telegram-ai-posting-hybrid-media';
const normalize = (value: string) =>
  value
    .normalize('NFKD')
    .toLocaleLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
@Injectable()
export class TelegramAiPostingGeneratorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
    private readonly gateway: AiGateway,
    private readonly sources: TelegramAiPostingSourceService,
    private readonly planningContext: TelegramChannelAiPlanningContextService,
    private readonly images: TelegramAiPostingImageService,
    private readonly sourceAccess: TelegramSourceAccessService,
  ) {}

  async generate(
    userId: string,
    channelId: string,
    count: number,
    mode: 'MANUAL' | 'AUTOMATIC' = 'MANUAL',
    autopilotRunId?: string,
    onProgress?: (
      item: TelegramAiPostingProgress,
      current: number,
      total: number,
    ) => void,
    topicOverride?: string,
    retrySlot?: TelegramAiPostingRetrySlot,
    onAccepted?: (runId: string) => void,
    recoveryRubricIds?: readonly string[],
    /** Saves one approved publication at once, so a killed run keeps its finished posts. */
    onReady?: TelegramAiPostingReadySaver,
    /** When each draft goes out: a season, or the day of the holiday it is about. */
    dateWindows?: readonly TelegramAiPostingDateWindow[],
  ) {
    if (
      !Number.isInteger(count) ||
      count < 1 ||
      count > MAX_TELEGRAM_AI_POSTING_BATCH_SIZE
    )
      throw new ConflictException('AI_POSTING_COUNT_INVALID');
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    const { channel, settings } = await readTelegramAiPostingGenerationSettings(this.prisma, workspaceId, channelId);
    const run = retrySlot
      ? { ...await claimTelegramAiPostingRetrySlot(this.prisma, workspaceId, channelId, retrySlot), editorialOffset: 0, existing: false }
      : await createTelegramAiPostingGenerationRun(
          this.prisma, workspaceId, channelId, count, settings.configurationVersion,
          (settings.configuration as { imageMode?: string } | null)?.imageMode === 'hybrid',
          Boolean(onAccepted),
        );
    onAccepted?.(run.id);
    if (run.existing) throw new TelegramAiPostingRunStopped();
    if (retrySlot) {
      const result = await this.generateRunContent(
        userId, channelId, 1, workspaceId, settings, mode, run.id, undefined,
        onProgress, channel?.language ?? '', channel?.photoUrl ?? null,
        topicOverride, 0, channel, retrySlot, false, undefined, undefined,
        retrySlot.editorialAssignment?.dateWindow && [retrySlot.editorialAssignment.dateWindow],
      ).catch((error: unknown): Awaited<ReturnType<typeof this.generateRunContent>> => ({
        generated: [],
        requested: 1,
        settingsVersion: settings.configurationVersion,
        sourceDiagnostics: telegramAiPostingSourceDiagnosticsFromError(error),
        unknownImageCost: false,
        failures: telegramAiPostingGenerationFailures(error).map((failure) => ({
          ...failure, publicationIndex: retrySlot.publicationIndex,
          topic: topicOverride ?? '',
        })),
        operations: (error as { postingOperations?: Run[] } | null)?.postingOperations ?? [],
      }));
      const settlement = await settleTelegramAiPostingRetrySlot(
        this.prisma, workspaceId, retrySlot,
        result.generated[0] && { ...result.generated[0], status: 'PENDING', savedPostId: null, rejectionReason: null },
        result.operations, result.failures.map((failure) => ({
          ...failure, publicationIndex: retrySlot.publicationIndex,
          ...(!result.generated.length ? { retryText: true } : {}),
          ...(retrySlot.imageMode ? { imageMode: retrySlot.imageMode } : {}),
        })),
      );
      return { ...result, ...settlement, runId: run.id, version: run.version + 1 };
    }
    const ready = trackTelegramAiPostingReadySaves(run, onReady);
    try {
      const result = await this.generateRunContent(
        userId,
        channelId,
        count,
        workspaceId,
        settings,
        mode,
        run.id,
        autopilotRunId,
        onProgress,
        channel?.language ?? '',
        channel?.photoUrl ?? null,
        topicOverride,
        run.editorialOffset,
        channel,
        undefined,
        Boolean(onAccepted),
        recoveryRubricIds,
        ready.save,
        dateWindows,
      );
      const publications = result.generated.map((item) => ({
        ...item,
        ...ready.state(item.publicationIndex),
        rejectionReason: null,
      }));
      const costs = telegramAiPostingRunCosts(result.operations);
      if (result.unknownImageCost) costs.image = null;
      await this.prisma.telegramAiPostingTestRun.update({
        where: { id: run.id, ...(onAccepted ? { status: 'RUNNING' } : {}) },
        data: {
          status: result.failures.length ? 'PARTIAL' : 'COMPLETED',
          publications: encodeAiPostingRunPublications(
            publications,
            result.sourceDiagnostics,
          ),
          failures: result.failures,
          operations: result.operations,
          planningCost: costs.planning,
          textCost: costs.text,
          imageCost: costs.image,
          reviewCost: costs.review,
          version: { increment: 1 },
        },
      });
      return {
        ...result,
        runId: run.id,
        version: ready.version() + 1,
        generated: publications,
      };
    } catch (error) {
      if (error instanceof TelegramAiPostingRunStopped || (onAccepted &&
        error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025')) throw error;
      const failedOperations =
        error && typeof error === 'object' && 'postingOperations' in error
          ? ((error as { postingOperations?: Run[] }).postingOperations ?? [])
          : [];
      const costs = telegramAiPostingRunCosts(failedOperations);
      await this.prisma.telegramAiPostingTestRun.update({
        where: { id: run.id, ...(onAccepted ? { status: 'RUNNING' } : {}) },
        data: {
          status: 'FAILED',
          publications: encodeAiPostingRunPublications(
            [],
            telegramAiPostingSourceDiagnosticsFromError(error),
          ),
          failures: telegramAiPostingGenerationFailures(error),
          operations: failedOperations,
          planningCost: costs.planning,
          textCost: costs.text,
          imageCost: costs.image,
          reviewCost: costs.review,
          version: { increment: 1 },
        },
      });
      throw error;
    }
  }

  private async generateRunContent(
    userId: string,
    channelId: string,
    count: number,
    workspaceId: string,
    settings: {
      configuration: Prisma.JsonValue;
      configurationVersion: number;
      aiDailyBudget: Prisma.Decimal | null;
      aiDailyBudgetEnabled: boolean;
      aiMonthlyBudget: Prisma.Decimal | null;
    },
    mode: 'MANUAL' | 'AUTOMATIC',
    testRunId: string,
    autopilotRunId?: string,
    onProgress?: (
      item: TelegramAiPostingProgress,
      current: number,
      total: number,
    ) => void,
    channelLanguage = '',
    channelPhotoUrl: string | null = null,
    topicOverride?: string,
    editorialOffset = 0,
    channel?: {
      title: string;
      username: string | null;
      description: string | null;
      inviteLink: string | null;
      defaultInviteLink: { url: string; isRevoked: boolean } | null;
      publicInviteLink: { url: string; isRevoked: boolean } | null;
      presentationIcon: any;
    } | null,
    retrySlot?: TelegramAiPostingRetrySlot,
    background = false,
    recoveryRubricIds?: readonly string[],
    saveReady?: ReturnType<typeof trackTelegramAiPostingReadySaves>['save'],
    dateWindows: readonly TelegramAiPostingDateWindow[] = [],
  ) {
    const assertActive = background
      ? () => assertTelegramAiPostingRunActive(this.prisma, workspaceId, testRunId)
      : undefined;
    const config = settings.configuration as Record<string, any>;
    const capabilities = await this.sourceAccess.publishingCapabilitiesForChannel(workspaceId, channelId);
    const captionLengthMax = aiPostingCaptionLimit(capabilities, config.autopilotScheduleViaBot === true);
    const sourceContext = await this.sources.collect({
      workspaceId,
      channelId,
      config: { ...config, sources: [...telegramAiPostingSphereSources(config), ...(Array.isArray(config.sources) ? config.sources : [])] },
      imageSelectionKey: testRunId,
    });
    const learningBlock = await readTelegramAiPostingLearningBlock(
      this.prisma,
      channelId,
      config,
    );
    const detectedLanguage = await resolveTelegramAiPostingLanguage(
      this.prisma,
      {
        workspaceId,
        channelId,
        configuredLanguage:
          typeof config.language === 'string' ? config.language : '',
        channelLanguage,
      },
    );
    const generationConfig: Record<string, any> = {
      ...config,
      ending: channelPostEnding(config.ending, channel),
      learningBlock,
      language:
        detectedLanguage ||
        detectTelegramAiPostingLanguage(sourceContext.history) ||
        telegramAiPostingLanguageName(sourceContext.editorialProfile.language),
    };
    generationConfig.ending = await normalizeChannelAvatarEmojiAlt(
      this.prisma,
      generationConfig.ending,
    );
    const calendar = topicOverride ? null : await this.planningContext.read(
      userId,
      workspaceId,
      channelId,
      false,
    );
    const previousRuns =
      (await this.prisma.telegramAiPostingTestRun.findMany({
        where: {
          workspaceId,
          telegramChannelId: channelId,
          id: { not: testRunId },
        },
        orderBy: { createdAt: 'desc' },
        take: 8,
        select: { publications: true },
      })) ?? [];
    const previousDrafts = previousRuns.flatMap((previousRun, runIndex) => {
      const decoded = decodeAiPostingRunPublications(previousRun.publications);
      return decoded.publications.flatMap((value) => {
        if (!value || typeof value !== 'object' || Array.isArray(value))
          return [];
        const post = value as Record<string, unknown>;
        return [
          {
            topic: typeof post.topic === 'string' ? post.topic : '',
            title: typeof post.title === 'string' ? post.title : '',
            text: typeof post.text === 'string' ? post.text.slice(0, 500) : '',
            imageSearchQuery: typeof post.imageSearchQuery === 'string' ? post.imageSearchQuery.slice(0, 120) : '',
            editorialMetadata: post.editorialMetadata,
            runIndex,
          },
        ];
      });
    });
    const inventory = autopilotRunId
      ? await readAiPostingEditorialHistory(this.prisma, workspaceId, channelId, config.historyMode, config.historyFrom)
      : null;
    const known = [
      ...(inventory?.titles ?? []),
      ...sourceContext.existingPosts.map((post) => post.title),
      ...previousDrafts.flatMap((post) => [post.topic, post.title]),
    ]
      .map(normalize)
      .filter(Boolean);
    const planningOperations: Run[] = [];
    const slotOperations = Array.from({ length: count }, (): Run[] => []);
    const allOperations = () => [...planningOperations, ...slotOperations.flat()];
    const progress = createTelegramAiPostingProgress(count, testRunId, onProgress);
    const checkpointPublications = decodeAiPostingRunPublications(retrySlot?.publications);
    let plannedSlots: Prisma.InputJsonObject[] = [];
    let checkpointFailures: Prisma.InputJsonArray = [];
    let pendingCheckpoint = Promise.resolve();
    const checkpoint = (includeProgress = true) => {
      const write = pendingCheckpoint.then(async () => {
        const changed = await this.prisma.telegramAiPostingTestRun.updateMany({
          where: { id: testRunId, workspaceId, status: 'RUNNING' },
          data: {
            ...(background && includeProgress ? { failures: checkpointFailures } : {}),
            operations: [...(retrySlot?.operations ?? []), ...allOperations()],
            ...(includeProgress ? {
              publications: {
                ...encodeAiPostingRunPublications(checkpointPublications.publications, checkpointPublications.sourceDiagnostics),
                progress: { ...progress.snapshot, stages: { ...progress.snapshot.stages } },
                ...(background ? { background: true, plannedSlots } : {}),
              },
            } : {}),
          },
        });
        if (background && !changed.count) throw new TelegramAiPostingRunStopped();
      });
      pendingCheckpoint = write.catch(() => {});
      return write;
    };
    const assertAutopilotCanGenerate = autopilotRunId ? async () => {
      const active = await this.prisma.telegramAiPostingSettings.findFirst({
        where: { workspaceId, telegramChannelId: channelId, autopilotEnabled: true, autopilotLeaseExpiresAt: { gt: new Date() } },
        select: { configuration: true },
      });
      if (!active || usesAutopilotStockOnly(active.configuration)) throw new TelegramAiPostingRunStopped();
    } : undefined;
    const keepAlive = async () => {
      await assertAutopilotCanGenerate?.();
      const { count } = await this.prisma.telegramAiPostingTestRun.updateMany({
        where: { id: testRunId, workspaceId, status: 'RUNNING' },
        data: { updatedAt: new Date() },
      });
      if (!count) throw new TelegramAiPostingRunStopped();
    };
    const execute = telegramAiPostingBatchExecutor(async (incoming) => {
      const request = { ...incoming, heartbeat: keepAlive };
      if (!assertAutopilotCanGenerate)
        return assertActive ? this.gateway.execute(request, assertActive) : this.gateway.execute(request);
      await assertAutopilotCanGenerate();
      return this.gateway.execute(
        request, assertAutopilotCanGenerate,
        (send) => dispatchOrdinaryAutopilotRequest(this.prisma, workspaceId, channelId, send),
      );
    }, assertActive);
    const invocationContext = {
      userId, workspaceId, channelId, testRunId, autopilotRunId, mode,
      dailyBudget: settings.aiDailyBudgetEnabled ? settings.aiDailyBudget?.toString() ?? null : null,
      monthlyBudget: settings.aiMonthlyBudget?.toString() ?? null,
      progress, checkpoint, execute,
    };
    const { invoke } = createTelegramAiPostingInvocation({ ...invocationContext, operations: planningOperations });
    try {
      const recent = telegramAiPostingChronologicalUses(
        inventory?.usage ?? [],
        previousDrafts.flatMap(({ editorialMetadata, runIndex }) =>
          editorialMetadata && typeof editorialMetadata === 'object' ? [{ runIndex, use: editorialMetadata }] : [],
        ),
      );
      const postcardProfile = telegramAiPostingPostcardProfile(channel?.title);
      const isPostcard = Boolean(postcardProfile);
      const holidayRubric = isPostcard && Array.isArray(generationConfig.rubrics)
        ? generationConfig.rubrics.find((rubric) => rubric?.name === HOLIDAY_POSTCARD_RUBRIC)
        : undefined;
      const holiday = holidayRubric && mode === 'MANUAL' && !topicOverride && !retrySlot && count >= 3
        ? upcomingPostcardOccasions(new Date(), calendar?.schedule?.timezone)
            .map((occasion) => ({ ...occasion, topic: `Святкова листівка: ${occasion.name} (${occasion.date})` }))
            .find(({ topic }) => !known.includes(normalize(topic)))
        : undefined;
      const selectionConfig = holidayRubric
        ? {
            ...generationConfig,
            rubrics: generationConfig.rubrics.filter(({ id }) => id !== holidayRubric.id),
            spheres: generationConfig.spheres?.filter(({ id }) => id !== holidayRubric.sphereId),
          }
        : generationConfig;
      const recoveryRubrics = recoveryRubricIds && isPostcard && mode === 'AUTOMATIC'
        ? selectionConfig.rubrics?.filter(({ id }) => recoveryRubricIds.includes(id)) ?? []
        : [];
      if (recoveryRubricIds && !recoveryRubrics.length)
        throw new ConflictException('AI_POSTING_POSTCARD_RUBRIC_UNAVAILABLE');
      const postcardSpheresUsed = new Set<string>();
      const rotationIndex = (offset: number) => mode === 'MANUAL'
        ? retrySlot?.publicationIndex ?? offset
        : editorialOffset + offset;
      const editorialSelections = Array.from({ length: count }, (_, offset) => {
        if (retrySlot?.editorialAssignment || retrySlot?.legacyVote)
          return restoreTelegramAiPostingEditorialSelection(generationConfig, retrySlot.editorialAssignment ?? {}, retrySlot.legacyVote);
        // A holiday post is about its holiday: the next sphere and rubric in turn would pull it elsewhere.
        if (isHolidayWindow(dateWindows[offset]))
          return restoreTelegramAiPostingEditorialSelection(generationConfig, holidayRubric
            ? { sphereId: holidayRubric.sphereId, rubricId: holidayRubric.id, lengthId: holidayRubric.lengthIds?.[0] }
            : {});
        const index = editorialOffset + (retrySlot?.publicationIndex ?? offset);
        if (recoveryRubrics.length) {
          const rubric = recoveryRubrics[index % recoveryRubrics.length];
          return restoreTelegramAiPostingEditorialSelection(generationConfig, {
            sphereId: rubric.sphereId,
            rubricId: rubric.id,
            lengthId: rubric.lengthIds?.[0],
          });
        }
        const unusedPostcardSpheres = isPostcard
          ? selectionConfig.spheres?.filter(({ id, parentId }) => !postcardSpheresUsed.has(parentId ?? id))
          : undefined;
        const currentConfig = unusedPostcardSpheres?.length
          ? { ...selectionConfig, spheres: unusedPostcardSpheres }
          : selectionConfig;
        const selection = holiday && offset === count - 1
          ? restoreTelegramAiPostingEditorialSelection(generationConfig, {
              sphereId: holidayRubric.sphereId,
              rubricId: holidayRubric.id,
              lengthId: holidayRubric.lengthIds?.[0],
            })
          : telegramAiPostingEditorialSelection(
              currentConfig,
              index,
              telegramAiPostingEditorialStep(currentConfig, rotationIndex(offset)) ? rotationIndex(offset) : index,
              recent,
              inventory?.rubricBoost,
            );
        const rootId = selection.parentSphere?.id ?? selection.sphere?.id;
        if (isPostcard && rootId) postcardSpheresUsed.add(rootId);
        recent.push(selection);
        return selection;
      });
      const preferences = telegramAiPostingMediaPreferences(generationConfig);
      const byPreference = new Map(preferences.map((preference) => [preference.id, preference]));
      const rotatePostcardStyles = postcardProfile === 'loved' &&
        generationConfig.visualVariety === true && generationConfig.imageMode === 'ai';
      const postcardStyles = preferences.filter(({ purpose }) => purpose !== 'SEARCH');
      const configuredVisualDirections = editorialSelections.map((_, index) =>
        readTelegramAiPostingVisualDirection(telegramAiPostingEditorialStep(
          generationConfig, rotationIndex(index), retrySlot?.editorialAssignment?.lengthId,
        )?.visualDirection),
      );
      const visualDirections = editorialSelections.map((_, index) =>
        retrySlot?.editorialAssignment?.visualDirection ??
        configuredVisualDirections[index] ??
        (generationConfig.visualVariety === true && !rotatePostcardStyles ? telegramAiPostingVisualDirection(editorialOffset + (retrySlot?.publicationIndex ?? index)) : undefined),
      );
      const assignedPreferences = editorialSelections.map(({ sphere, parentSphere }, index) =>
        byPreference.get(retrySlot?.editorialAssignment?.mediaPreferenceId ?? '') ??
        (rotatePostcardStyles && postcardStyles.length
          ? postcardStyles[(retrySlot?.editorialAssignment?.postcardOrdinal ?? editorialOffset + (retrySlot?.publicationIndex ?? index)) % postcardStyles.length]
          : byPreference.get(sphere?.mediaPreferenceId ?? parentSphere?.mediaPreferenceId)),
      );
      const topics: string[] = topicOverride ? [topicOverride]
        : dateWindows.every(isHolidayWindow) ? dateWindows.map(holidayTopic) : [];
      if (!topics.length && calendar) {
        const planning = telegramAiPostingPlanningContextText(calendar);
        const holidayInstruction = isPostcard
          ? holiday
            ? `The final slot is reserved for ${holiday.name} on ${holiday.date}. Other topics must be everyday greetings, varying the daypart, audience and situation according to their rubrics.`
            : 'Use everyday greetings that vary by daypart, audience and situation. Do not invent a date or plan a named calendar holiday in this batch.'
          : '';
        const evergreen = dateWindows.length ? `\n${telegramAiPostingSeasonPlanRule(dateWindows)}`
          : usesAutopilotEvergreen(generationConfig, mode) ? `\n${telegramAiPostingEvergreenRule(isPostcard)}` : '';
        const prompt = telegramAiPostingPlanPrompt(
          generationConfig, sourceContext, `${holidayInstruction} ${planning}`, count, [...previousDrafts, ...(inventory?.titles ?? []).map((title) => ({ title, topic: title, text: '' }))], editorialSelections, assignedPreferences, visualDirections,
        ) + evergreen;
        for (const attempt of [1, 2]) {
          try {
            const reply = await invoke('planning', 'TELEGRAM_POSTING_PLAN', attempt === 1
              ? prompt
              : `${prompt}${telegramAiPostingPlanRetryInstruction(count)}`, attempt);
            const proposed = parseTelegramAiPostingTopics(reply, count);
            if (holiday) proposed[count - 1] = holiday.topic;
            const distinct = new Set(known);
            for (const topic of proposed) {
              const key = normalize(topic);
              if (!key || distinct.has(key))
                throw new BadGatewayException('AI_POSTING_TOPIC_REPETITION');
              distinct.add(key);
            }
            topics.push(...proposed);
            // The planner may correct a form that cannot illustrate its topic (food is not a landscape).
            if (!retrySlot?.editorialAssignment?.visualDirection)
              readTelegramAiPostingPlannedForms(reply, count).forEach((form, index) => {
                if (form && visualDirections[index] && !configuredVisualDirections[index]) visualDirections[index] = form;
              });
            break;
          } catch (error) {
            const code = telegramAiPostingGenerationErrorCode(error);
            if (attempt === 2 || !['AI_POSTING_PLAN_INVALID', 'AI_POSTING_PLANNING_OUTPUT_INVALID', 'AI_POSTING_TOPIC_REPETITION'].includes(code))
              throw error;
          }
        }
      }
      if (topics.length < count)
        throw new BadGatewayException('AI_POSTING_TOPIC_REPETITION');
      // A greeting card repeats its wish on purpose: what differs is the picture.
      const repeatGuard = mode === 'AUTOMATIC' && !isPostcard
        ? await readTelegramAiPostingRepeatGuard(this.prisma, workspaceId, channelId, generationConfig.ending)
        : undefined;
      const mediaRunState = createTelegramAiPostingMediaRunState();
      const channelAvatar = generationConfig.useChannelAvatarInMedia === true
        ? this.images.prepareChannelAvatar(channelPhotoUrl)
        : Promise.resolve(null);
      const results: Array<Awaited<ReturnType<typeof generateTelegramAiPostingDraft>> & {
        publicationIndex: number;
      }> = [];
      const failures: Array<{
        publicationIndex: number;
        topic: string;
        code: string;
        imageMode?: 'found' | 'ai';
        editorialAssignment?: TelegramAiPostingEditorialAssignment;
        reasons?: string[];
      }> = [];
      const planningCost = planningOperations.some(({ stage }) => stage === 'planning')
        ? telegramAiPostingRunCosts(planningOperations).planning
        : null;
      const allocatedPlanningCost = planningCost
        ? new Prisma.Decimal(planningCost)
            .div(count)
            .toDecimalPlaces(12, Prisma.Decimal.ROUND_UP)
            .toString()
        : null;
      const hybrid = generationConfig.imageMode === 'hybrid';
      const mediaModes = topics.slice(0, count).map((_, offset) => hybrid
        ? retrySlot?.imageMode ?? telegramAiPostingHybridMediaMode(
            editorialOffset + (retrySlot?.publicationIndex ?? offset), generationConfig.hybridSearchPercent,
          )
        : undefined);
      const requiresFound = (index: number) => !visualDirections[index] && assignedPreferences[index]?.purpose === 'SEARCH';
      for (const [index, imageMode] of mediaModes.entries()) {
        if (!requiresFound(index)) continue;
        if (hybrid && imageMode === 'ai') {
          const replacement = mediaModes.findIndex((mode, candidate) => mode === 'found' && !requiresFound(candidate));
          if (replacement !== -1) mediaModes[replacement] = 'ai';
        }
        mediaModes[index] = 'found';
      }
      const slotPlans = topics.slice(0, count).map((topic, index) => {
        const publicationIndex = retrySlot?.publicationIndex ?? index;
        const postcardOrdinal = retrySlot?.editorialAssignment?.postcardOrdinal ?? editorialOffset + publicationIndex;
        const visualDirection = visualDirections[index];
        const selection = editorialSelections[index];
        return {
          publicationIndex, topic,
          ...(mediaModes[index] ? { imageMode: mediaModes[index] } : {}),
          editorialAssignment: {
            ...(visualDirection ? { visualDirection, visualMotif: retrySlot?.editorialAssignment?.visualMotif ??
              telegramAiPostingVisualMotif(visualDirection, postcardOrdinal) } : {}),
            ...(isPostcard ? { postcardOrdinal } : {}),
            ...(dateWindows[index] ? { dateWindow: dateWindows[index] } : {}),
            ...(assignedPreferences[index]?.id ? { mediaPreferenceId: assignedPreferences[index].id } : {}),
            ...(selection.sphere?.id ? { sphereId: selection.sphere.id } : {}),
            ...(selection.rubric?.id ? { rubricId: selection.rubric.id } : {}),
            ...(selection.lengths.length === 1 ? { lengthId: selection.lengths[0].id } : {}),
          },
        };
      });
      if (background) {
        plannedSlots = slotPlans;
        checkpointPublications.sourceDiagnostics = sourceContext.sourceDiagnostics;
        await checkpoint();
      }
      const activeMedia = new Set<Promise<void>>();
      const generateSlot = async (topic: string, offset: number) => {
        const { publicationIndex, imageMode, editorialAssignment } = slotPlans[offset];
        const { visualDirection, visualMotif } = editorialAssignment;
        const operations = slotOperations[offset];
        const invocation = createTelegramAiPostingInvocation({ ...invocationContext, operations, publicationIndex });
        const editorialSelection = editorialSelections[offset];
        let releaseMedia: (() => void) | undefined;
        try {
          const selectedSphere = editorialSelection.sphere;
          const publicationContext = selectedSphere
            ? {
                ...sourceContext,
                sourceContexts: sourceContext.sourceContexts.filter((item) =>
                  !item.includes('[website sphere-') ||
                  [selectedSphere, editorialSelection.parentSphere].some((sphere) =>
                    sphere && item.includes(`[website sphere-${String(sphere.id).slice(0, 80)}-`)),
                ),
              }
            : sourceContext;
          const generated = await generateTelegramAiPostingDraft(
            {
              userId,
              workspaceId,
              channelId,
              channelUsername: channel?.username,
              channelTitle: channel?.title,
              captionLengthMax,
              topic,
              postcardOrdinal: editorialAssignment.postcardOrdinal ?? editorialOffset + publicationIndex,
              occasionDate: holiday && offset === count - 1 ? holiday.date : undefined,
              dateWindow: editorialAssignment.dateWindow,
              imageMode,
              visualDirection,
              requireVisualConnection: Boolean(configuredVisualDirections[offset]),
              visualMotif,
              assignedPreferenceId: assignedPreferences[offset]?.id,
              fallbackToGeneration: true,
              config: {
                ...generationConfig, editorialSelection,
                recentImageSearches: previousDrafts.map(({ imageSearchQuery }) => imageSearchQuery).filter(Boolean).slice(0, 5),
              },
              channelAvatar,
              watermarkChannelAvatar:
                generationConfig.useChannelAvatarInMedia === true,
              watermarkSizePercent: Number(generationConfig.channelAvatarWatermarkSize) || 12,
              watermarkX: Number(generationConfig.channelAvatarWatermarkX ?? 100),
              watermarkY: Number(generationConfig.channelAvatarWatermarkY ?? 100),
              watermarkOpacityPercent: Number(generationConfig.channelAvatarWatermarkOpacity) || 100,
              watermarkGlass: generationConfig.channelAvatarWatermarkGlass !== false,
              watermarkLook: normalizeTelegramAiPostingWatermarkLook(generationConfig.channelAvatarWatermarkLook),
              context: publicationContext,
              repeatGuard,
              mediaRunState,
              execute,
              planningCost: allocatedPlanningCost,
              planningOperations,
              onMediaProgress: async () => {
                while (activeMedia.size >= 5) await Promise.race(activeMedia);
                const media = new Promise<void>((resolve) => { releaseMedia = resolve; });
                activeMedia.add(media);
                void media.then(() => activeMedia.delete(media));
                await invocation.startImage();
              },
              onImageSearchRound: async (round) => {
                if (background && round > 1) await invocation.startImage(round);
              },
              assertActive,
              invoke: invocation.invoke,
              operations,
              mode,
              testRunId,
              autopilotRunId,
              publicationIndex,
              aiDailyBudget: settings.aiDailyBudgetEnabled ? settings.aiDailyBudget?.toString() ?? null : null,
              aiMonthlyBudget: settings.aiMonthlyBudget?.toString() ?? null,
            },
            { images: this.images, costs: telegramAiPostingRunCosts },
          );
          const mediaReady = Boolean(generated.imageUrl) && generated.mediaReadiness === 'READY';
          const mediaStatus = mediaReady ? 'COMPLETED'
            : generated.mediaReadiness === 'MISSING' ? 'MISSING' : 'FAILED';
          invocation.finish(mediaStatus, 1);
          results.push({ ...generated, publicationIndex });
          const publication = { ...generated, publicationIndex, status: 'PENDING', rejectionReason: null, savedPostId: null };
          progress.emit({ stage: 'publication', status: mediaReady ? 'COMPLETED' : 'FAILED', publicationIndex, publication });
          if (!mediaReady)
            failures.push({
              publicationIndex,
              topic,
              code: generated.mediaFailureCode ?? 'AI_POSTING_IMAGE_MISSING',
            });
          if (background) checkpointPublications.publications.push(publication);
          else if (saveReady && mediaReady) {
            const stored = { ...publication, status: 'APPROVED', savedPostId: null as string | null };
            const index = checkpointPublications.publications.push(stored) - 1;
            await checkpoint();
            // In the checkpoint queue: a checkpoint between reading and writing the run would undo the save.
            const saving = pendingCheckpoint.then(async () => {
              stored.savedPostId = await saveReady(stored, index);
              stored.status = 'SAVED_DRAFT';
            });
            // A refused save is tried once more when the whole run is stored.
            pendingCheckpoint = saving.catch(() => { stored.status = 'PENDING'; });
            await pendingCheckpoint;
          }
        } catch (error) {
          if (error instanceof TelegramAiPostingRunStopped) throw error;
          const code = telegramAiPostingGenerationErrorCode(error);
          invocation.fail(code.startsWith('AI_POSTING_REVIEW_')
            ? 'review'
            : code.startsWith('AI_POSTING_IMAGE_') ? 'image' : 'text');
          const failedOperation =
            telegramAiPostingOperationFromError<Run>(error);
          if (failedOperation && !operations.some((item) => item.operationId === failedOperation.operationId))
            operations.push({ ...failedOperation, publicationIndex });
          failures.push({
            publicationIndex,
            topic,
            code: telegramAiPostingGenerationErrorCode(error),
            ...(imageMode ? { imageMode } : {}),
            editorialAssignment,
            ...(telegramAiPostingGenerationErrorReasons(error).length
              ? { reasons: telegramAiPostingGenerationErrorReasons(error) }
              : {}),
          });
          progress.emit({ stage: 'publication', status: 'FAILED', publicationIndex });
        } finally {
          releaseMedia?.();
        }
        if (background) {
          checkpointFailures = failures;
          await checkpoint();
        }
      };
      const outcomes = await Promise.allSettled(topics.slice(0, count).map(generateSlot));
      for (const outcome of outcomes) {
        if (outcome.status === 'rejected') throw outcome.reason;
      }
      results.sort((left, right) => left.publicationIndex - right.publicationIndex);
      failures.sort((left, right) => left.publicationIndex - right.publicationIndex);
      const operations = allOperations();
      if (!results.length)
        throw new BadGatewayException({
          code: 'AI_POSTING_NO_DRAFTS_CREATED',
          failures,
          operations,
        });
      return {
        generated: results,
        failures,
        requested: count,
        settingsVersion: settings.configurationVersion,
        operations,
        sourceDiagnostics: sourceContext.sourceDiagnostics,
        unknownImageCost: results.some((item) => item.imageCostUnknown),
      };
    } catch (error) {
      if (error && typeof error === 'object')
        Object.assign(error, {
          postingOperations: allOperations(),
          sourceDiagnostics: sourceContext.sourceDiagnostics,
        });
      throw error;
    }
  }
}
