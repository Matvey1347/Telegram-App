import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { WorkspaceRole } from '@prisma/client';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  Matches,
} from 'class-validator';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { StreamResponseService } from '../../../common/stream/stream-response.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { TelegramManagedPostScheduledResetService } from './telegram-managed-post-scheduled-reset.service';
import { TelegramManagedPostRescheduleBatchDto } from './telegram-managed-post-reschedule-batch.dto';
import { TelegramManagedPostRecoverySnapshotService } from './telegram-managed-post-recovery-snapshot.service';
import { TelegramManagedPostInitialNativeReconciliationService } from './telegram-managed-post-initial-native-reconciliation.service';
import { TelegramManagedPostLegacyNativeIdentityService } from './telegram-managed-post-legacy-native-identity.service';
import { TelegramManagedPostNativeCancellationReconciliationService } from './telegram-managed-post-native-cancellation-reconciliation.service';

export class ReconcileInitialNativeScheduleDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique()
  @Matches(/^[1-9]\d{0,9}$/, { each: true })
  scheduledMessageIds!: string[];
}

export class ReconcileNativeCancellationPublicationDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique()
  @Matches(/^[1-9]\d{0,9}$/, { each: true })
  publishedMessageIds!: string[];
}

export class VerifyLegacyNativeIdentityDto extends ReconcileInitialNativeScheduleDto {
  @Matches(/^[1-9]\d{0,19}$/)
  originalTelegramUserId!: string;

  @Matches(/^-?\d{1,23}$/)
  originalTelegramChatId!: string;
}

@UseGuards(JwtAuthGuard)
@Controller('telegram-channels')
export class TelegramManagedPostRecoveryController {
  constructor(
    private readonly scheduledReset: TelegramManagedPostScheduledResetService,
    private readonly streams: StreamResponseService,
    private readonly snapshot: TelegramManagedPostRecoverySnapshotService,
    private readonly initialNative: TelegramManagedPostInitialNativeReconciliationService,
    private readonly workspace: WorkspaceService,
    private readonly legacyNative: TelegramManagedPostLegacyNativeIdentityService,
    private readonly nativeCancellation: TelegramManagedPostNativeCancellationReconciliationService,
  ) {}

  @Post(':id/managed-posts/:postId/reconcile-initial-native-schedule')
  async reconcileInitialNativeSchedule(
    @CurrentUser() user: JwtUser,
    @Param('id') channelId: string,
    @Param('postId') postId: string,
    @Body() body: ReconcileInitialNativeScheduleDto,
  ) {
    const { workspaceId } = await this.workspace.requireWorkspaceRole(
      user.sub,
      [WorkspaceRole.owner],
    );
    return this.initialNative.reconcile({
      workspaceId,
      channelId,
      postId,
      scheduledMessageIds: body.scheduledMessageIds,
    });
  }

  @Post(':id/managed-posts/:postId/reconcile-native-cancellation-publication')
  async reconcileNativeCancellationPublication(
    @CurrentUser() user: JwtUser,
    @Param('id') channelId: string,
    @Param('postId') postId: string,
    @Body() body: ReconcileNativeCancellationPublicationDto,
  ) {
    const { workspaceId } = await this.workspace.requireWorkspaceRole(
      user.sub,
      [WorkspaceRole.owner],
    );
    return this.nativeCancellation.reconcile({
      workspaceId,
      channelId,
      postId,
      publishedMessageIds: body.publishedMessageIds,
    });
  }

  @Post(':id/managed-posts/:postId/verify-legacy-native-identity')
  async verifyLegacyNativeIdentity(
    @CurrentUser() user: JwtUser,
    @Param('id') channelId: string,
    @Param('postId') postId: string,
    @Body() body: VerifyLegacyNativeIdentityDto,
  ) {
    const { workspaceId } = await this.workspace.requireWorkspaceRole(
      user.sub,
      [WorkspaceRole.owner],
    );
    return this.legacyNative.verify({
      workspaceId,
      channelId,
      postId,
      scheduledMessageIds: body.scheduledMessageIds,
      originalTelegramChatId: body.originalTelegramChatId,
      originalTelegramUserId: body.originalTelegramUserId,
    });
  }

  @Get(':id/recovery-managed-posts-snapshot')
  recoverySnapshot(
    @CurrentUser() user: JwtUser,
    @Param('id') channelId: string,
  ) {
    return this.snapshot.snapshot(user.sub, channelId);
  }

  @Post(':id/managed-posts/reset-scheduled-to-drafts')
  resetScheduledToDrafts(
    @CurrentUser() user: JwtUser,
    @Param('id') channelId: string,
    @Body() body: TelegramManagedPostRescheduleBatchDto,
  ) {
    return this.scheduledReset.resetChannelScheduledPosts(user.sub, channelId, body?.postIds);
  }

  @Post(':id/managed-posts/reschedule-all')
  rescheduleAll(@CurrentUser() user: JwtUser, @Param('id') channelId: string) {
    return this.scheduledReset.rescheduleChannelScheduledPosts(
      user.sub,
      channelId,
    );
  }

  @Post(':id/managed-posts/reschedule-all-stream')
  rescheduleAllStream(
    @CurrentUser() user: JwtUser,
    @Param('id') channelId: string,
    @Body() body: TelegramManagedPostRescheduleBatchDto,
    @Res() response: Response,
  ) {
    return this.streams.stream(response, {
      eventPrefix: 'telegram_channel.managed_posts_reschedule_all',
      // Telegram may take a while to accept a scheduled media post. Keep
      // Railway's idle stream alive while the per-post operation is running.
      heartbeatIntervalMs: 15_000,
      action: (onProgress) =>
        this.scheduledReset.rescheduleChannelScheduledPosts(
          user.sub,
          channelId,
          onProgress,
          body.postIds,
        ),
    });
  }

  @Get(':id/reschedule-managed-posts-plan')
  rescheduleAllCandidates(
    @CurrentUser() user: JwtUser,
    @Param('id') channelId: string,
  ) {
    return this.scheduledReset.listChannelRescheduleCandidates(
      user.sub,
      channelId,
    );
  }
}
