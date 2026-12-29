import { HttpException } from '@nestjs/common';
import type { ModuleRef } from '@nestjs/core';
import { resolveForWorkspace } from '../../../common/workspace-scoped-provider';
import type { WorkspaceJobAccessTarget } from '../../operations/workspace-jobs/workspace-job-registry.service';
import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';

/** Whoever sees the sale sees its job; acting on it needs to edit it. */
export async function authorizeAdSaleJob(
  moduleRef: ModuleRef,
  userId: string,
  { workspaceId, subjectId }: WorkspaceJobAccessTarget,
  action: 'view' | 'manage',
) {
  const access = await resolveForWorkspace(
    moduleRef,
    TelegramAdSalesHttpAuthorizationService,
    workspaceId,
  );
  try {
    await access.requireSale(
      userId,
      subjectId ?? '',
      action === 'view' ? 'view' : 'edit',
    );
    return true;
  } catch (error) {
    if (error instanceof HttpException) return false;
    throw error;
  }
}
