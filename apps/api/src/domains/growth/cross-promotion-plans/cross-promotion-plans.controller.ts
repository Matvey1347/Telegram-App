import {
  Body,
  Controller,
  Delete,
  Patch,
  Get,
  GoneException,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { PROMOTION_SCHEDULE_KEYS } from '@telegram-system/shared';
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
  ScheduleCrossPromotionPlanDto,
  UpdateCrossPromotionPlanDetailsDto,
} from './dto';
import { StreamResponseService } from '../../../common/stream/stream-response.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { CrossPromotionPlanSchedulingService } from './cross-promotion-plan-scheduling.service';
import { CrossPromotionPlanBotNotificationService } from './cross-promotion-plan-bot-notification.service';
import { CrossPromotionPlanDraftService } from './cross-promotion-plan-draft.service';
import { CrossPromotionPlanHold } from './cross-promotion-plan-hold.interceptor';
import { CrossPromotionPlanHoldService } from './cross-promotion-plan-hold.service';
import { CrossPromotionPublicationTimeMoveService } from './cross-promotion-publication-time-move.service';
import { CrossPromotionRemovalAdmissionService } from './cross-promotion-removal-admission.service';
import { CrossPromotionScheduleAdmissionService } from './cross-promotion-schedule-admission.service';
import {
  CrossPromotionPermissionGuard,
  VpPermission,
} from './cross-promotion-permission.guard';

function retiredStreamRoute(replacement: string) {
  return new GoneException({
    code: 'CROSS_PROMOTION_STREAM_RETIRED',
    message: 'This page is out of date. Refresh the page and try again.',
    replacement,
  });
}

@UseGuards(JwtAuthGuard, CrossPromotionPermissionGuard)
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
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly removal: CrossPromotionRemovalAdmissionService,
  ) {}

  @Get()
  list(@CurrentUser() user: JwtUser, @Query('kind') kind?: string) {
    return this.service.list(user.sub, kind);
  }

  @Get(':id')
  get(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.service.get(user.sub, id);
  }

  /** Retired by task 27: a tab opened before the job flow still calls it. */
  @Post('schedule-stream')
  retiredCreateStream() {
    throw retiredStreamRoute('schedule-jobs');
  }

  /** Saves the plan and starts the job that creates its posts. */
  @Post('schedule-jobs')
  @VpPermission('advertising.schedule', 'advertising.create')
  @HttpCode(202)
  admitSchedule(
    @CurrentUser() user: JwtUser,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: ScheduleCrossPromotionPlanDto,
  ) {
    return this.admission.createAndSchedule(user.sub, dto, key);
  }

  /** Starts the job for a saved draft; a plan in other hands is refused. */
  @Post(':id/resume-jobs')
  @VpPermission('advertising.schedule', 'advertising.editAny')
  @HttpCode(202)
  admitResume(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Headers('idempotency-key') key: string | undefined,
  ) {
    return this.admission.resume(user.sub, id, key);
  }

  /** Takes a saved plan for rescheduling and starts the job that rebuilds it. */
  @Post(':id/reschedule-jobs')
  @VpPermission('advertising.schedule', 'advertising.editAny')
  @HttpCode(202)
  admitReschedule(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: ScheduleCrossPromotionPlanDto,
  ) {
    return this.admission.reschedule(user.sub, id, dto, key);
  }

  /** Takes a saved plan and starts the job that republishes it at once. */
  @Post(':id/publish-now-jobs')
  @VpPermission('posts.publish', 'advertising.editAny')
  @HttpCode(202)
  admitPublishNow(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: CreateCrossPromotionPlanDto,
  ) {
    return this.admission.publishNow(user.sub, id, dto, key);
  }

  /** Starts the job that edits partner posts in place in every channel. */
  @Post(':id/publication-update-jobs')
  @VpPermission('posts.publish', 'advertising.editAny')
  @HttpCode(202)
  admitPublicationUpdate(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query('publicationId') publicationId: string | string[] | undefined,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: CreateCrossPromotionPlanDto,
  ) {
    const ids = [...new Set([publicationId ?? []].flat())];
    return this.admission.updatePublication(user.sub, id, ids, dto, key);
  }

  /** Starts the job that republishes one partner post at once. */
  @Post(':id/publications/:publicationId/publish-now-jobs')
  @VpPermission('posts.publish', 'advertising.editAny')
  @HttpCode(202)
  admitPublicationPublishNow(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('publicationId') publicationId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: CreateCrossPromotionPlanDto,
  ) {
    return this.admission.publishPublicationNow(
      user.sub,
      id,
      publicationId,
      dto,
      key,
    );
  }

  @Post('drafts')
  @VpPermission('advertising.create')
  saveDraft(
    @CurrentUser() user: JwtUser,
    @Body() dto: SaveCrossPromotionPlanDraftDto,
  ) {
    return this.drafts.save(user.sub, dto);
  }

  @Patch(':id/draft')
  @VpPermission('advertising.editAny')
  @UseInterceptors(CrossPromotionPlanHold)
  updateDraft(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: SaveCrossPromotionPlanDraftDto,
  ) {
    return this.drafts.save(user.sub, dto, id);
  }

  /**
   * Starts the job that removes the posts from Telegram and then the plan. No
   * hold here: the job itself is refused while another request changes the plan.
   */
  @Delete(':id')
  @VpPermission('advertising.deleteAny')
  @HttpCode(202)
  remove(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.removal.remove(user.sub, id);
  }

  @Patch(':id/title')
  @VpPermission('advertising.editAny')
  rename(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: RenameCrossPromotionPlanDto,
  ) {
    return this.service.rename(user.sub, id, dto.title);
  }

  @Post(':id/merge')
  @VpPermission('advertising.editAny', 'advertising.deleteAny')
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
  @VpPermission('advertising.editAny')
  refreshInviteLinkData(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.service.refreshInviteLinkData(user.sub, id);
  }

  @Patch(':id')
  @VpPermission('advertising.editAny')
  @UseInterceptors(CrossPromotionPlanHold)
  updateCompleted(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: CreateCrossPromotionPlanDto,
  ) {
    // New future posts are scheduled in Telegram here too, so a caller never
    // has to pick between this route and `:id/added-placements`.
    return this.scheduling.addPlacements(user.sub, id, dto, () =>
      this.authorization.requireAny(user.sub, PROMOTION_SCHEDULE_KEYS),
    );
  }

  /** A started plan gets new future partner posts, scheduled in Telegram. */
  @Post(':id/added-placements')
  @VpPermission('advertising.schedule', 'advertising.editAny')
  @UseInterceptors(CrossPromotionPlanHold)
  addPlacements(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: CreateCrossPromotionPlanDto,
  ) {
    return this.scheduling.addPlacements(user.sub, id, dto);
  }

  @Patch(':id/details')
  @VpPermission('advertising.editAny')
  @UseInterceptors(CrossPromotionPlanHold)
  updateDetails(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: UpdateCrossPromotionPlanDetailsDto,
  ) {
    return this.service.updateDetails(user.sub, id, dto);
  }

  /** Retired by task 27: a tab opened before the job flow still calls it. */
  @Post(':id/schedule-stream')
  retiredRescheduleStream() {
    throw retiredStreamRoute(':id/reschedule-jobs');
  }

  /** Retired by task 27: a tab opened before the job flow still calls it. */
  @Post(':id/publish-now-stream')
  retiredPublishNowStream() {
    throw retiredStreamRoute(':id/publish-now-jobs');
  }

  /** Retired by task 27: a tab opened before the job flow still calls it. */
  @Patch(':id/publications/:publicationId/telegram')
  retiredPublicationUpdateStream() {
    throw retiredStreamRoute(':id/publication-update-jobs');
  }

  /**
   * Moves a scheduled publication in Telegram (every channel at `from`).
   * 403 until the workspace is allowed, 409 with per-channel results when
   * Telegram refused a channel. See CrossPromotionPublicationTimesMoveResponse.
   */
  @Patch(':id/publications/:publicationId/times')
  @VpPermission('advertising.schedule', 'advertising.editAny')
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
  @VpPermission('advertising.schedule', 'advertising.editAny')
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
  @VpPermission('advertising.schedule', 'advertising.editAny')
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
  @VpPermission('posts.publish', 'advertising.editAny')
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

  /** Retired by task 27: a tab opened before the job flow still calls it. */
  @Post(':id/resume-stream')
  retiredResumeStream() {
    throw retiredStreamRoute(':id/resume-jobs');
  }

  @Post(':id/send-to-bot')
  @VpPermission('advertising.editAny')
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
