import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';

export async function requireCrmWriteContext(
  authorization: WorkspaceAuthorizationService,
  userId: string,
) {
  await authorization.require(userId, 'adSales.crm.view');
  const access = await authorization.context(userId);
  if (
    !(await authorization.can(userId, 'adSales.crm.editOwn')) &&
    !(await authorization.can(userId, 'adSales.crm.editAny'))
  ) {
    throw new ForbiddenException('Insufficient CRM edit permission');
  }
  return access;
}

export async function requireWritableCrmContact(
  prisma: PrismaService,
  authorization: WorkspaceAuthorizationService,
  userId: string,
  contactId: string,
) {
  const access = await requireCrmWriteContext(authorization, userId);
  const row = await prisma.telegramAdvertiser.findFirst({
    where: { id: contactId, workspaceId: access.workspaceId },
    select: {
      id: true,
      workspaceId: true,
      ownerMemberId: true,
      archivedAt: true,
    },
  });
  if (!row) throw new NotFoundException('CRM Contact not found');
  await authorization.requireOwnOrAny(
    userId,
    { assignedMemberId: row.ownerMemberId },
    'adSales.crm.editOwn',
    'adSales.crm.editAny',
  );
  return row;
}

/** Match the intersection of Inbox visibility and edit permissions. */
export async function crmConversationWriteScope(
  authorization: WorkspaceAuthorizationService,
  userId: string,
) {
  const access = await authorization.require(userId, 'adSales.crm.view');
  const writable = await authorization.scope(
    userId,
    'adSales.crm.editOwn',
    'adSales.crm.editAny',
  );
  const visible = await authorization.scope(
    userId,
    'adSales.crm.viewOwn',
    'adSales.crm.viewAny',
  );
  const ownerMemberId = 'assignedMemberId' in writable
    ? writable.assignedMemberId
    : 'assignedMemberId' in visible ? visible.assignedMemberId : undefined;
  return { workspaceId: access.workspaceId, ownerMemberId };
}
