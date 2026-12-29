import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PROMOTION_SCHEDULE_KEYS } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';

const PERMISSION = 'cross-promotion-permission';
export const VpPermission = (...permissions: string[]) =>
  SetMetadata(PERMISSION, { permissions, folder: false });
export const VpFolderPermission = (...permissions: string[]) =>
  SetMetadata(PERMISSION, { permissions, folder: true });

@Injectable()
export class CrossPromotionPermissionGuard implements CanActivate {
  constructor(
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext) {
    const policy = this.reflector.get<{
      permissions: string[];
      folder: boolean;
    }>(PERMISSION, context.getHandler());
    if (!policy) return true;
    const request = context.switchToHttp().getRequest<{
      user: { sub: string };
      params: { id?: string };
      body?: { sourcePlanId?: string };
    }>();
    const userId = request.user.sub;
    for (const permission of policy.permissions) {
      if (permission === 'advertising.schedule') {
        await this.authorization.requireAny(userId, PROMOTION_SCHEDULE_KEYS);
        continue;
      }
      if (
        !permission.startsWith('advertising.') ||
        !permission.endsWith('Any')
      ) {
        await this.authorization.require(userId, permission);
        continue;
      }
      if (await this.authorization.can(userId, permission)) continue;
      const own = permission.replace(/Any$/, 'Own');
      const access = await this.authorization.require(userId, own);
      const ids = [request.params.id, request.body?.sourcePlanId].filter(
        (id): id is string => !!id,
      );
      if (!ids.length) throw new ForbiddenException('Missing promotion');
      for (const id of ids) {
        const args = {
          where: { id, workspaceId: access.workspaceId },
          select: { createdByUserId: true },
        } as const;
        const plan = policy.folder
          ? await this.prisma.mutualPromotionFolder.findFirst(args)
          : await this.prisma.crossPromotionPlan.findFirst(args);
        if (!plan && !policy.folder && (await this.removed(args.where, userId)))
          continue;
        if (plan?.createdByUserId !== userId)
          throw new ForbiddenException(
            'Insufficient workspace ownership permission',
          );
      }
    }
    return true;
  }

  /** The author of a finished removal may ask for it again: not an intruder. */
  private async removed(
    { id, workspaceId }: { id: string; workspaceId: string },
    actorUserId: string,
  ) {
    const job = await this.prisma.workspaceJob.findFirst({
      where: {
        workspaceId,
        actorUserId,
        kind: 'cross_promotion.remove',
        subjectType: 'CROSS_PROMOTION_PLAN',
        subjectId: id,
        status: 'SUCCEEDED',
      },
      select: { id: true },
    });
    return Boolean(job);
  }
}
