import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  mixin,
  type Type,
  UnauthorizedException,
} from '@nestjs/common';
import type { WorkspaceJobSubject } from '@telegram-system/shared';
import type { JwtUser } from '../../../common/current-user.decorator';
import { WorkspaceJobsService } from './workspace-jobs.service';

/**
 * Guard for a route that changes an item outside a job. While the item has an
 * unfinished job the route answers `WORKSPACE_JOB_SUBJECT_BUSY` with the job's
 * id. It is a check before the action, not a lock: a request that began
 * before the job was admitted is not stopped. `param` names the route
 * parameter that holds the item's id. It runs after the authentication guard
 * of the controller and before the section's own permission check.
 */
export function WorkspaceJobSubjectIdle(
  type: WorkspaceJobSubject['type'],
  param = 'id',
): Type<CanActivate> {
  @Injectable()
  class WorkspaceJobSubjectIdleGuard implements CanActivate {
    constructor(private readonly jobs: WorkspaceJobsService) {}

    async canActivate(context: ExecutionContext) {
      const request = context
        .switchToHttp()
        .getRequest<{ user?: JwtUser; params: Record<string, string> }>();
      if (!request.user?.sub) throw new UnauthorizedException();
      await this.jobs.assertSubjectIdle(request.user.sub, {
        type,
        id: request.params[param],
      });
      return true;
    }
  }
  return mixin(WorkspaceJobSubjectIdleGuard);
}
