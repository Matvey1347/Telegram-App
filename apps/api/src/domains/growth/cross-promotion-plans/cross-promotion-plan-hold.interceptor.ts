import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  UnauthorizedException,
} from '@nestjs/common';
import { finalize } from 'rxjs';
import type { JwtUser } from '../../../common/current-user.decorator';
import { CrossPromotionPlanHoldService } from './cross-promotion-plan-hold.service';

/**
 * For a route that changes the plan named by `:id` outside a job: refused
 * while a job is working on the plan, and marks the plan until the handler
 * has ended, however it ends. A streamed action ends with its handler.
 */
@Injectable()
export class CrossPromotionPlanHold implements NestInterceptor {
  constructor(private readonly holds: CrossPromotionPlanHoldService) {}

  async intercept(context: ExecutionContext, next: CallHandler) {
    const request = context
      .switchToHttp()
      .getRequest<{ user?: JwtUser; params: Record<string, string> }>();
    if (!request.user?.sub) throw new UnauthorizedException();
    const release = await this.holds.hold(request.user.sub, request.params.id);
    return next.handle().pipe(finalize(() => void release()));
  }
}
