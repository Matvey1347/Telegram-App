import {
  Body,
  Controller,
  Get,
  GoneException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramManagedPostScheduledResetService } from './telegram-managed-post-scheduled-reset.service';
import { TelegramManagedPostRescheduleBatchDto } from './telegram-managed-post-reschedule-batch.dto';
import { TelegramManagedPostRecoverySnapshotService } from './telegram-managed-post-recovery-snapshot.service';

@UseGuards(JwtAuthGuard)
@Controller('telegram-channels')
export class TelegramManagedPostRecoveryController {
  constructor(
    private readonly scheduledReset: TelegramManagedPostScheduledResetService,
    private readonly snapshot: TelegramManagedPostRecoverySnapshotService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}

  @Get(':id/recovery-managed-posts-snapshot')
  recoverySnapshot(
    @CurrentUser() user: JwtUser,
    @Param('id') channelId: string,
  ) {
    return this.snapshot.snapshot(user.sub, channelId);
  }

  @Post(':id/managed-posts/reset-scheduled-to-drafts')
  async resetScheduledToDrafts(
    @CurrentUser() user: JwtUser,
    @Param('id') channelId: string,
    @Body() body: TelegramManagedPostRescheduleBatchDto,
  ) {
    await this.authorization.require(user.sub, 'posts.schedule');
    return this.scheduledReset.resetChannelScheduledPosts(
      user.sub,
      channelId,
      body?.postIds,
    );
  }

  /** Retired: a page opened before `reschedule-jobs` is told to refresh. */
  @Post([
    ':id/managed-posts/reschedule-all',
    ':id/managed-posts/reschedule-all-stream',
  ])
  retiredReschedule(): never {
    throw rescheduleRetired();
  }

  @Get(':id/reschedule-managed-posts-plan')
  retiredReschedulePlan(): never {
    throw rescheduleRetired();
  }
}

const rescheduleRetired = () =>
  new GoneException({
    code: 'TELEGRAM_POST_RESCHEDULE_RETIRED',
    message: 'This page is out of date. Refresh the page and try again.',
    replacement: 'reschedule-jobs',
  });
