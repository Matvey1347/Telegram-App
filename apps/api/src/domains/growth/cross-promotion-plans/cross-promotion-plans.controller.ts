import {
  Body,
  Controller,
  Delete,
  Patch,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UseGuards,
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
  RenameCrossPromotionPlanDto,
  SaveCrossPromotionPlanDraftDto,
  UpdateCrossPromotionPlanDetailsDto,
} from './dto';
import { StreamResponseService } from '../../../common/stream/stream-response.service';
import { CrossPromotionPlanSchedulingService } from './cross-promotion-plan-scheduling.service';
import { CrossPromotionPlanBotNotificationService } from './cross-promotion-plan-bot-notification.service';
import { CrossPromotionPlanDraftService } from './cross-promotion-plan-draft.service';

import { CrossPromotionLegacyMutationService } from './cross-promotion-legacy-mutation.service';

@UseGuards(JwtAuthGuard)
@Controller('cross-promotion-plans')
export class CrossPromotionPlansController {
  constructor(
    private readonly service: CrossPromotionPlansService,
    private readonly scheduling: CrossPromotionPlanSchedulingService,
    private readonly streamResponse: StreamResponseService,
    private readonly botNotification: CrossPromotionPlanBotNotificationService,
    private readonly drafts: CrossPromotionPlanDraftService,
    private readonly legacy: CrossPromotionLegacyMutationService,
  ) {}

  @Get()
  list(@CurrentUser() user: JwtUser, @Query('kind') kind?: string) {
    return this.service.list(user.sub, kind);
  }

  @Get(':id/legacy-mutations')
  legacyMutationHistory(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.legacy.history(user.sub, id);
  }
  @Post(':id/legacy-mutations/:operationId/cancel')
  cancelLegacyMutation(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('operationId', ParseUUIDPipe) operationId: string,
  ) {
    return this.legacy.cancel(user.sub, id, operationId);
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

  @Post('drafts')
  saveDraft(
    @CurrentUser() user: JwtUser,
    @Body() dto: SaveCrossPromotionPlanDraftDto,
  ) {
    return this.drafts.save(user.sub, dto);
  }

  @Patch(':id/draft')
  updateDraft(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: SaveCrossPromotionPlanDraftDto,
  ) {
    return this.drafts.save(user.sub, dto, id);
  }

  @Delete(':id')
  remove(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.legacy.run(user.sub, id, 'REMOVE', {}, () =>
      this.scheduling.remove(user.sub, id),
    );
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
  mergeHistorical(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: MergeCrossPromotionPlanDto,
  ) {
    return this.service.mergeHistorical(user.sub, id, dto.sourcePlanId);
  }

  @Post(':id/refresh-invite-links')
  refreshInviteLinkData(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.service.refreshInviteLinkData(user.sub, id);
  }

  @Patch(':id')
  updateCompleted(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: CreateCrossPromotionPlanDto,
  ) {
    return this.service.updateCompleted(user.sub, id, dto);
  }

  @Patch(':id/details')
  updateDetails(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: UpdateCrossPromotionPlanDetailsDto,
  ) {
    return this.service.updateDetails(user.sub, id, dto);
  }

  @Post(':id/schedule-stream')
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
        this.legacy.run(user.sub, id, 'REPLACE_SCHEDULE', dto, () =>
          this.scheduling.replaceAndSchedule(
            user.sub,
            id,
            dto,
            onProgress,
            signal,
          ),
        ),
    });
  }

  @Post(':id/publish-now-stream')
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
        this.legacy.run(user.sub, id, 'REPLACE_PUBLISH_NOW', dto, () =>
          this.scheduling.replaceAndPublishNow(
            user.sub,
            id,
            dto,
            onProgress,
            signal,
          ),
        ),
    });
  }

  @Patch(':id/publications/:publicationId/telegram')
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
        this.legacy.run(
          user.sub,
          id,
          'UPDATE_PUBLICATION',
          { publicationId, dto },
          () =>
            this.scheduling.updatePublicationInTelegram(
              user.sub,
              id,
              publicationId,
              dto,
              onProgress,
              signal,
            ),
        ),
    });
  }

  @Patch(':id/publications/:publicationId/channels/:channelId/schedule')
  updatePublicationChannelSchedule(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('publicationId') publicationId: string,
    @Param('channelId') channelId: string,
    @Body() dto: CreateCrossPromotionPlanDto,
  ) {
    return this.legacy.run(
      user.sub,
      id,
      'UPDATE_CHANNEL_SCHEDULE',
      { publicationId, channelId, dto },
      () =>
        this.scheduling.updatePublicationChannelSchedule(
          user.sub,
          id,
          publicationId,
          channelId,
          dto,
        ),
    );
  }

  @Post(':id/publications/:publicationId/channels/:channelId/replace-schedule')
  replacePublicationChannelSchedule(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('publicationId') publicationId: string,
    @Param('channelId') channelId: string,
    @Body() dto: CreateCrossPromotionPlanDto,
  ) {
    return this.legacy.run(
      user.sub,
      id,
      'REPLACE_CHANNEL_SCHEDULE',
      { publicationId, channelId, dto },
      () =>
        this.scheduling.replacePublicationChannelSchedule(
          user.sub,
          id,
          publicationId,
          channelId,
          dto,
        ),
    );
  }

  @Post(':id/publications/:publicationId/publish-now-stream')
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
        this.legacy.run(
          user.sub,
          id,
          'REPLACE_PUBLICATION_NOW',
          { publicationId, dto },
          () =>
            this.scheduling.replacePublicationAndPublishNow(
              user.sub,
              id,
              publicationId,
              dto,
              onProgress,
              signal,
            ),
        ),
    });
  }

  @Post(':id/resume-stream')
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
        this.legacy.run(user.sub, id, 'RESUME', {}, () =>
          this.scheduling.resume(user.sub, id, onProgress, signal),
        ),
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
