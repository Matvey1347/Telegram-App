import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Request } from 'express';
import type { JwtUser } from '../../../common/current-user.decorator';
import { hasWorkspacePermission } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';

@Injectable()
export class TelegramUserAccountsGuard implements CanActivate {
  constructor(
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(execution: ExecutionContext) {
    const request = execution.switchToHttp().getRequest<
      Request<
        { id?: string },
        unknown,
        {
          assignedMemberId?: string | null;
          isPriorityPublisher?: boolean | null;
        }
      > & { user: JwtUser }
    >();
    const access = await this.authorization.context(request.user.sub);
    if (request.method === 'GET') return true;
    const any = hasWorkspacePermission(access, 'mtproto.manageAny');
    const own = hasWorkspacePermission(access, 'mtproto.manageOwn');
    if (!any && !own)
      throw new ForbiddenException(
        'Missing MTProto account management permission',
      );
    if (!any && request.body?.isPriorityPublisher !== undefined) {
      throw new ForbiddenException(
        'Managing publication priority requires access to all MTProto accounts',
      );
    }
    if (request.params.id) {
      const account =
        await this.prisma.telegramUserAccountIntegration.findFirst({
          where: { id: request.params.id, workspaceId: access.workspaceId },
          select: { assignedMemberId: true },
        });
      if (!account)
        throw new NotFoundException('Telegram user account not found');
      if (!any && account.assignedMemberId !== access.memberId)
        throw new ForbiddenException('Insufficient MTProto account permission');
    }
    if (
      !any &&
      request.body?.assignedMemberId !== undefined &&
      request.body.assignedMemberId !== access.memberId
    ) {
      throw new ForbiddenException('Insufficient MTProto account permission');
    }
    return true;
  }
}
