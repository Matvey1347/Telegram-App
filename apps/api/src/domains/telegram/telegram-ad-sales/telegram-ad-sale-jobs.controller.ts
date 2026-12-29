import {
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
import { TelegramAdSalesCancelPublicationsAdmissionService } from './telegram-ad-sales-cancel-publications-admission.service';
import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';

/**
 * Routes that start a job for a saved sale. Without `TelegramAdSaleIdleGuard`:
 * it would refuse the repeat of a request whose own job is running. A sale busy
 * with another job is refused by the admission itself.
 */
@UseGuards(JwtAuthGuard)
@Controller('telegram-ad-sales')
export class TelegramAdSaleJobsController {
  constructor(
    private readonly access: TelegramAdSalesHttpAuthorizationService,
    private readonly cancellation: TelegramAdSalesCancelPublicationsAdmissionService,
  ) {}

  @Post(':saleId/cancel-publication-jobs')
  @HttpCode(202)
  async cancelPublications(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Headers('idempotency-key') key: string | undefined,
  ): Promise<WorkspaceJobAdmission> {
    await this.access.requireSale(user.sub, saleId, 'edit');
    return this.cancellation.admit(user.sub, saleId, key);
  }
}
