import { Controller, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramCrmAudienceBackfillJob } from './telegram-crm-audience-backfill-job.service';

@UseGuards(JwtAuthGuard)
@Controller('telegram-crm/audience-backfill')
export class TelegramCrmAudienceBackfillController {
  constructor(
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly jobs: TelegramCrmAudienceBackfillJob,
  ) {}

  @Get()
  async status(@CurrentUser() user: JwtUser) {
    const access = await this.authorization.require(
      user.sub,
      'adSales.crm.viewAny',
    );
    return this.jobs.status(access.workspaceId);
  }
}
