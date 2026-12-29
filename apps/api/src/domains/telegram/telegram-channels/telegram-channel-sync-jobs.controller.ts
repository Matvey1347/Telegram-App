import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { SyncNowDto } from './dto';
import { TelegramChannelSyncAdmissionService } from './telegram-channel-sync-admission.service';
import { SYNC_CHANNEL_PERMISSION } from './telegram-channel-sync-job';

/** Hands the synchronization of one channel to a server job. */
@UseGuards(JwtAuthGuard)
@Controller('telegram-channels/:id/sync-jobs')
export class TelegramChannelSyncJobsController {
  constructor(
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly admission: TelegramChannelSyncAdmissionService,
  ) {}

  @Post()
  @HttpCode(202)
  async admit(
    @CurrentUser() user: JwtUser,
    @Param('id') channelId: string,
    @Body() dto: SyncNowDto,
    @Headers('idempotency-key') key: string | undefined,
  ) {
    await this.authorization.require(user.sub, SYNC_CHANNEL_PERMISSION);
    return this.admission.admit(user.sub, channelId, dto, key);
  }

  @Get(':jobId/outcome')
  async outcome(
    @CurrentUser() user: JwtUser,
    @Param('id') channelId: string,
    @Param('jobId') jobId: string,
  ) {
    await this.authorization.require(user.sub, SYNC_CHANNEL_PERMISSION);
    return this.admission.outcome(user.sub, channelId, jobId);
  }
}
