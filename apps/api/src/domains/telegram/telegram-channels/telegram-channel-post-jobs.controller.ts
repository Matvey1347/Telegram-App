import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { WorkspaceJobAdmission } from '@telegram-system/shared';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import {
  DeletePostsDto,
  PublishPostGroupDto,
  ScheduleManagedPostsBatchDto,
  SchedulePostGroupSequenceDto,
} from './dto';
import { TelegramChannelRescheduleAdmissionService } from './telegram-channel-reschedule-admission.service';
import { TelegramPostScheduleBatchAdmissionService } from './telegram-post-schedule-batch-admission.service';
import { TelegramPostsActionAdmissionService } from './telegram-posts-action-admission.service';
import { POSTS_ACTIONS } from './telegram-posts-action-job';
import { SCHEDULE_BATCH_PERMISSION } from './telegram-post-schedule-batch-job';

/** Routes that hand work on the posts of a channel to a server job. */
@UseGuards(JwtAuthGuard)
@Controller('telegram-channels')
export class TelegramChannelPostJobsController {
  constructor(
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly scheduleBatch: TelegramPostScheduleBatchAdmissionService,
    private readonly rescheduling: TelegramChannelRescheduleAdmissionService,
    private readonly actions: TelegramPostsActionAdmissionService,
  ) {}

  @Post(':id/managed-posts/schedule-batch-jobs')
  @HttpCode(202)
  async schedule(
    @CurrentUser() user: JwtUser,
    @Param('id') channelId: string,
    @Body() dto: ScheduleManagedPostsBatchDto,
    @Headers('idempotency-key') key: string | undefined,
  ): Promise<WorkspaceJobAdmission> {
    await this.authorization.require(user.sub, SCHEDULE_BATCH_PERMISSION);
    return this.scheduleBatch.admit(user.sub, channelId, dto, key);
  }

  @Post(':id/managed-posts/reschedule-jobs')
  @HttpCode(202)
  async reschedule(
    @CurrentUser() user: JwtUser,
    @Param('id') channelId: string,
    @Headers('idempotency-key') key: string | undefined,
  ): Promise<WorkspaceJobAdmission> {
    await this.authorization.require(user.sub, SCHEDULE_BATCH_PERMISSION);
    return this.rescheduling.admit(user.sub, channelId, key);
  }

  @Post('post-groups/:groupId/schedule-sequence-jobs')
  @HttpCode(202)
  async scheduleSequence(
    @CurrentUser() user: JwtUser,
    @Param('groupId') groupId: string,
    @Body() dto: SchedulePostGroupSequenceDto,
    @Headers('idempotency-key') key: string | undefined,
  ): Promise<WorkspaceJobAdmission> {
    await this.authorization.require(user.sub, SCHEDULE_BATCH_PERMISSION);
    return this.scheduleBatch.admitSequence(user.sub, groupId, dto, key);
  }

  @Post('post-groups/:groupId/publish-jobs')
  @HttpCode(202)
  async publishGroup(
    @CurrentUser() user: JwtUser,
    @Param('groupId') groupId: string,
    @Body() dto: PublishPostGroupDto,
    @Headers('idempotency-key') key: string | undefined,
  ): Promise<WorkspaceJobAdmission> {
    await this.authorization.require(
      user.sub,
      POSTS_ACTIONS['posts.publish_group'].permission,
    );
    return this.actions.publishGroup(user.sub, groupId, dto, key);
  }

  @Post('post-groups/:groupId/reset-jobs')
  @HttpCode(202)
  async resetGroup(
    @CurrentUser() user: JwtUser,
    @Param('groupId') groupId: string,
    @Headers('idempotency-key') key: string | undefined,
  ): Promise<WorkspaceJobAdmission> {
    await this.authorization.require(
      user.sub,
      POSTS_ACTIONS['posts.reset_group'].permission,
    );
    return this.actions.resetGroup(user.sub, groupId, key);
  }

  @Post(':id/managed-posts/delete-jobs')
  @HttpCode(202)
  async deletePosts(
    @CurrentUser() user: JwtUser,
    @Param('id') channelId: string,
    @Body() dto: DeletePostsDto,
    @Headers('idempotency-key') key: string | undefined,
  ): Promise<WorkspaceJobAdmission> {
    await this.authorization.require(
      user.sub,
      POSTS_ACTIONS['posts.delete_batch'].permission,
    );
    return this.actions.deletePosts(user.sub, channelId, dto, key);
  }
}
