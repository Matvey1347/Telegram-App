import { ForbiddenException } from '@nestjs/common';
import type { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';

/** The lead agent talks about money and clients, so it belongs to the workspace owner. */
export async function requireLeadOwner(
  authorization: WorkspaceAuthorizationService,
  userId: string,
) {
  const access = await authorization.require(userId, 'operations.manageAi');
  if (!access.isOwner) throw new ForbiddenException();
  return access.workspaceId;
}
