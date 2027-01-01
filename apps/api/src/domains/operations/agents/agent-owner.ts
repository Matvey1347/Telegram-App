import { ForbiddenException } from '@nestjs/common';
import type { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';

/** Agents that talk about money and clients belong to the workspace owner. */
export async function requireAgentOwner(
  authorization: WorkspaceAuthorizationService,
  userId: string,
) {
  const access = await authorization.require(userId, 'operations.manageAi');
  if (!access.isOwner) throw new ForbiddenException();
  return access.workspaceId;
}
