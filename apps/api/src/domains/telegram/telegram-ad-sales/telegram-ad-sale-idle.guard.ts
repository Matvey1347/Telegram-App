import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { JwtUser } from '../../../common/current-user.decorator';
import { WorkspaceJobsService } from '../../operations/workspace-jobs/workspace-jobs.service';

/**
 * While the job of a sale is unfinished, the routes that change that sale
 * answer `WORKSPACE_JOB_SUBJECT_BUSY` (ADR 0002). Put on whole controllers, so
 * a new route is covered too: every `:saleId` and `:id` there is a sale. Only
 * `pay-leads` names its sales in the body: it adds money and touches no post.
 */
@Injectable()
export class TelegramAdSaleIdleGuard implements CanActivate {
  constructor(private readonly jobs: WorkspaceJobsService) {}

  async canActivate(context: ExecutionContext) {
    const { method, params, user } = context.switchToHttp().getRequest<{
      method: string;
      params: Record<string, string>;
      user?: JwtUser;
    }>();
    const id = params.saleId ?? params.id;
    if (method === 'GET' || !id) return true;
    if (!user?.sub) throw new UnauthorizedException();
    await this.jobs.assertSubjectIdle(user.sub, {
      type: 'TELEGRAM_AD_SALE',
      id,
    });
    return true;
  }
}
