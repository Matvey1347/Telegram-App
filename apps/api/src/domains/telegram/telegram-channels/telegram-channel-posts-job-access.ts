import { HttpException } from '@nestjs/common';
import type { ModuleRef } from '@nestjs/core';
import { resolveForWorkspace } from '../../../common/workspace-scoped-provider';
import type { WorkspaceJobAccessTarget } from '../../operations/workspace-jobs/workspace-job-registry.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';

/** A job on the posts of a channel asks for the right of the same action. */
export async function authorizeChannelPostsJob(
  moduleRef: ModuleRef,
  userId: string,
  { workspaceId }: WorkspaceJobAccessTarget,
  permission: string,
) {
  const access = await resolveForWorkspace(
    moduleRef,
    WorkspaceAuthorizationService,
    workspaceId,
  );
  try {
    return await access.can(userId, permission);
  } catch (error) {
    if (error instanceof HttpException) return false;
    throw error;
  }
}
