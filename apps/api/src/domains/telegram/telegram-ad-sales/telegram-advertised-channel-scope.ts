import type { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { ForbiddenException } from '@nestjs/common';

/** Without CRM visibility, do not inspect another card merely because its link is in a post. */
export async function advertisedChannelScope(
  authorization: WorkspaceAuthorizationService,
  userId: string,
) {
  if (!(await authorization.can(userId, 'adSales.crm.view'))) return undefined;
  try {
    const scope = await authorization.scope(
      userId,
      'adSales.crm.viewOwn',
      'adSales.crm.viewAny',
    );
    return 'assignedMemberId' in scope && scope.assignedMemberId
      ? { ownerMemberId: scope.assignedMemberId }
      : {};
  } catch (error) {
    if (error instanceof ForbiddenException) return undefined;
    throw error;
  }
}
