import {
  Body,
  Controller,
  Delete,
  Patch,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';
import {
  CreateCrossPromotionPlanDto,
  MergeCrossPromotionPlanDto,
  MoveCrossPromotionPublicationTimesDto,
  RenameCrossPromotionPlanDto,
  SaveCrossPromotionPlanDraftDto,
  UpdateCrossPromotionPlanDetailsDto,
} from './dto';
import { StreamResponseService } from '../../../common/stream/stream-response.service';
import { CrossPromotionPlanSchedulingService } from './cross-promotion-plan-scheduling.service';
import { CrossPromotionPlanBotNotificationService } from './cross-promotion-plan-bot-notification.service';
import { CrossPromotionPlanDraftService } from './cross-promotion-plan-draft.service';
import { CrossPromotionPlanHold } from './cross-promotion-plan-hold.interceptor';
import { CrossPromotionPlanHoldService } from './cross-promotion-plan-hold.service';
import { CrossPromotionPublicationTimeMoveService } from './cross-promotion-publication-time-move.service';
import { CrossPromotionScheduleAdmissionService } from './cross-promotion-schedule-admission.service';

@UseGuards(JwtAuthGuard)
@Controller('cross-promotion-plans')
export class CrossPromotionPlansController {
  constructor(
    private readonly service: CrossPromotionPlansService,
    private readonly scheduling: CrossPromotionPlanSchedulingService,
    private readonly streamResponse: StreamResponseService,
    private readonly botNotification: CrossPromotionPlanBotNotificationService,
    private readonly drafts: CrossPromotionPlanDraftService,
    private readonly timeMoves: CrossPromotionPublicationTimeMoveService,
    private readonly holds: CrossPromotionPlanHoldService,
    private readonly admission: CrossPromotionScheduleAdmissionService,
  ) {}

  @Get()
  list(@CurrentUser() user: JwtUser, @Query('kind') kind?: string) {
    return this.service.list(user.sub, kind);
  }

  @Post('schedule-stream')
  createAndSchedule(
    @CurrentUser() user: JwtUser,
    @Body() dto: CreateCrossPromotionPlanDto,
    @Res() res: Response,
  ) {
    return this.streamResponse.stream(res, {
      eventPrefix: 'cross_promotion_plan.schedule_stream',
      heartbeatIntervalMs: 15_000,
      persistLifecycleLogs: false,
      action: (onProgress, signal) =>
        this.scheduling.createAndSchedule(user.sub, dto, onProgress, signal),
    });
  }

  /** Saves the plan and starts the job that creates its posts. */
  @Post('schedule-jobs')
  @HttpCode(202)
  admitSchedule(
    @CurrentUser() user: JwtUser,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: CreateCrossPromotionPlanDto,
  ) {
    return this.admission.createAndSchedule(user.sub, dto, key);
  }

  /** Starts the job for a saved draft; a plan in other hands is refused. */
  @Post(':id/resume-jobs')
  @HttpCode(202)
  admitResume(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Headers('idempotency-key') key: string | undefined,
  ) {
    return this.admission.resume(user.sub, id, key);
  }

  @Post('drafts')
  saveDraft(
    @CurrentUser() user: JwtUser,
    @Body() dto: SaveCrossPromotionPlanDraftDto,
  ) {
    return this.drafts.save(user.sub, dto);
  }

  @Patch(':id/draft')
  @UseInterceptors(CrossPromotionPlanHold)
  updateDraft(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: SaveCrossPromotionPlanDraftDto,
  ) {
    return this.drafts.save(user.sub, dto, id);
  }

  @Delete(':id')
  @UseInterceptors(CrossPromotionPlanHold)
  remove(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.scheduling.remove(user.sub, id);
  }

  @Patch(':id/title')
  rename(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: RenameCrossPromotionPlanDto,
  ) {
    return this.service.rename(user.sub, id, dto.title);
  }

  @Post(':id/merge')
  @UseInterceptors(CrossPromotionPlanHold)
  async mergeHistorical(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: MergeCrossPromotionPlanDto,
  ) {
    // The merge deletes the source plan, which the hold of `:id` does not see.
    const release = await this.holds.hold(user.sub, dto.sourcePlanId);
    try {
      return await this.service.mergeHistorical(user.sub, id, dto.sourcePlanId);
    } finally {
      await release();
    }
  }

  @Post(':id/refresh-invite-links')
  refreshInviteLinkData(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.service.refreshInviteLinkData(user.sub, id);
  }

  @Patch(':id')
  @UseInterceptors(CrossPromotionPlanHold)
  updateCompleted(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: CreateCrossPromotionPlanDto,
  ) {
    return this.service.updateCompleted(user.sub, id, dto);
  }

  @Patch(':id/details')
  @UseInterceptors(CrossPromotionPlanHold)
  updateDetails(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: UpdateCrossPromotionPlanDetailsDto,
  ) {
    return this.service.updateDetails(user.sub, id, dto);
  }

  @Post(':id/schedule-stream')
  @UseInterceptors(CrossPromotionPlanHold)
  replaceAndSchedule(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: CreateCrossPromotionPlanDto,
    @Res() res: Response,
  ) {
    return this.streamResponse.stream(res, {
      eventPrefix: 'cross_promotion_plan.reschedule_stream',
      heartbeatIntervalMs: 15_000,
      persistLifecycleLogs: false,
      action: (onProgress, signal) =>
        this.scheduling.replaceAndSchedule(
          user.sub,
          id,
          dto,
          onProgress,
          signal,
        ),
    });
  }

  @Post(':id/publish-now-stream')
  @UseInterceptors(CrossPromotionPlanHold)
  replaceAndPublishNow(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: CreateCrossPromotionPlanDto,
    @Res() res: Response,
  ) {
    return this.streamResponse.stream(res, {
      eventPrefix: 'cross_promotion_plan.publish_now_stream',
      persistLifecycleLogs: false,
      action: (onProgress, signal) =>
        this.scheduling.replaceAndPublishNow(
          user.sub,
          id,
          dto,
          onProgress,
          signal,
        ),
    });
  }

  @Patch(':id/publications/:publicationId/telegram')
  @UseInterceptors(CrossPromotionPlanHold)
  updatePublicationInTelegram(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('publicationId') publicationId: string,
    @Body() dto: CreateCrossPromotionPlanDto,
    @Res() res: Response,
  ) {
    return this.streamResponse.stream(res, {
      eventPrefix: 'cross_promotion_plan.publication_update_stream',
      persistLifecycleLogs: false,
      action: (onProgress, signal) =>
        this.scheduling.updatePublicationInTelegram(
          user.sub,
          id,
          publicationId,
          dto,
          onProgress,
          signal,
        ),
    });
  }

  /**
   * Moves a scheduled publication in Telegram (every channel at `from`).
   * 403 until the workspace is allowed, 409 with per-channel results when
   * Telegram refused a channel. See CrossPromotionPublicationTimesMoveResponse.
   */
  @Patch(':id/publications/:publicationId/times')
  @UseInterceptors(CrossPromotionPlanHold)
  movePublicationTimes(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('publicationId') publicationId: string,
    @Body() dto: MoveCrossPromotionPublicationTimesDto,
  ) {
    return this.timeMoves.move(user.sub, id, publicationId, {
      from: new Date(dto.from),
      to: new Date(dto.to),
    });
  }

  @Patch(':id/publications/:publicationId/channels/:channelId/schedule')
  @UseInterceptors(CrossPromotionPlanHold)
  updatePublicationChannelSchedule(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('publicationId') publicationId: string,
    @Param('channelId') channelId: string,
    @Body() dto: CreateCrossPromotionPlanDto,
  ) {
    return this.scheduling.updatePublicationChannelSchedule(
      user.sub,
      id,
      publicationId,
      channelId,
      dto,
    );
  }

  @Post(':id/publications/:publicationId/channels/:channelId/replace-schedule')
  @UseInterceptors(CrossPromotionPlanHold)
  replacePublicationChannelSchedule(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('publicationId') publicationId: string,
    @Param('channelId') channelId: string,
    @Body() dto: CreateCrossPromotionPlanDto,
  ) {
    return this.scheduling.replacePublicationChannelSchedule(
      user.sub,
      id,
      publicationId,
      channelId,
      dto,
    );
  }

  @Post(':id/publications/:publicationId/publish-now-stream')
  @UseInterceptors(CrossPromotionPlanHold)
  replacePublicationAndPublishNow(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('publicationId') publicationId: string,
    @Body() dto: CreateCrossPromotionPlanDto,
    @Res() res: Response,
  ) {
    return this.streamResponse.stream(res, {
      eventPrefix: 'cross_promotion_plan.publication_publish_now_stream',
      persistLifecycleLogs: false,
      action: (onProgress, signal) =>
        this.scheduling.replacePublicationAndPublishNow(
          user.sub,
          id,
          publicationId,
          dto,
          onProgress,
          signal,
        ),
    });
  }

  @Post(':id/resume-stream')
  @UseInterceptors(CrossPromotionPlanHold)
  resume(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    return this.streamResponse.stream(res, {
      eventPrefix: 'cross_promotion_plan.resume_stream',
      heartbeatIntervalMs: 15_000,
      persistLifecycleLogs: false,
      action: (onProgress, signal) =>
        this.scheduling.resume(user.sub, id, onProgress, signal),
    });
  }

  @Post(':id/send-to-bot')
  sendToBot(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.botNotification.send(user.sub, id);
  }

  @Get(':id/bot-notification-preview')
  previewBotNotification(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ) {
    return this.botNotification.preview(user.sub, id);
  }
}
