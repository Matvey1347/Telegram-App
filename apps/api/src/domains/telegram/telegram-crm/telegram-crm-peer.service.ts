import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { CrmPeer } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { UpsertCrmPeerDto } from './telegram-crm.dto';
import { isPrismaUniqueConflict } from './telegram-crm-prisma-errors';
import { wakeAudienceMessages } from './telegram-crm-audience-message-wake';

export const crmPeerSelect = {
  id: true,
  workspaceId: true,
  telegramUserId: true,
  contactId: true,
  username: true,
  firstName: true,
  lastName: true,
  photoUrl: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.TelegramCrmPeerSelect;

type PeerRow = Prisma.TelegramCrmPeerGetPayload<{
  select: typeof crmPeerSelect;
}>;
type PeerChanges = Partial<
  Pick<
    PeerRow,
    'contactId' | 'username' | 'firstName' | 'lastName' | 'photoUrl'
  >
>;

export const mapCrmPeer = (row: PeerRow): CrmPeer => ({
  ...row,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

@Injectable()
export class TelegramCrmPeerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}

  async upsert(userId: string, dto: UpsertCrmPeerDto, options?: { manualAttach?: boolean; expectedContactId?: string | null }): Promise<CrmPeer> {
    const access = await this.authorization.require(
      userId,
      'adSales.crm.editAny',
    );
    const telegramUserId = dto.telegramUserId.trim();
    for (let attempt = 0; ; attempt += 1) {
      try {
        const row = await this.prisma.$transaction((tx) =>
          this.upsertInTransaction(tx, access.workspaceId, telegramUserId, dto, options?.manualAttach ? userId : undefined, options?.expectedContactId),
        );
        if (dto.contactId) wakeAudienceMessages();
        return mapCrmPeer(row);
      } catch (error) {
        const conflict = error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034';
        if (attempt >= 2 || (!conflict && !isPrismaUniqueConflict(error))) throw error;
      }
    }
  }

  private async upsertInTransaction(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    telegramUserId: string,
    dto: UpsertCrmPeerDto,
    manualActorId?: string,
    expectedContactId?: string | null,
  ) {
    if (manualActorId && dto.contactId) {
      await tx.$queryRaw`SELECT "id" FROM "TelegramCrmConversation" WHERE "workspaceId" = ${workspaceId} AND "telegramCrmPeerId" IN (SELECT "id" FROM "TelegramCrmPeer" WHERE "workspaceId" = ${workspaceId} AND "telegramUserId" = ${telegramUserId}) ORDER BY "id" FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "TelegramCrmPeer" WHERE "workspaceId" = ${workspaceId} AND "telegramUserId" = ${telegramUserId} FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "TelegramAdvertiser" WHERE "id" = ${dto.contactId} AND "workspaceId" = ${workspaceId} FOR UPDATE`;
    }
    await this.requireContact(tx, workspaceId, dto.contactId);
    const recordManualAttach = async () => {
      if (!manualActorId || !dto.contactId) return;
      const metadata = { origin: 'MANUAL_TELEGRAM_ATTACH', telegramUserId };
      const existing = await tx.telegramAdvertiserActivity.findFirst({
        where: { workspaceId, advertiserId: dto.contactId, type: 'CONTACT_ADDED', metadata: { equals: metadata } },
        select: { id: true },
      });
      if (!existing) await tx.telegramAdvertiserActivity.create({ data: {
        workspaceId, advertiserId: dto.contactId, actorUserId: manualActorId,
        type: 'CONTACT_ADDED', title: 'Telegram contact attached', occurredAt: new Date(), metadata,
      } });
    };
    const existing = await tx.telegramCrmPeer.findUnique({
      where: { workspaceId_telegramUserId: { workspaceId, telegramUserId } },
      select: crmPeerSelect,
    });
    if (expectedContactId !== undefined && (existing?.contactId ?? null) !== expectedContactId) {
      throw new ConflictException('CRM peer changed; retry attachment');
    }
    if (!existing) {
      const created = await tx.telegramCrmPeer.create({
        data: {
          workspaceId,
          telegramUserId,
          contactId: dto.contactId ?? null,
          username: this.username(dto.username),
          firstName: dto.firstName ?? null,
          lastName: dto.lastName ?? null,
          photoUrl: dto.photoUrl ?? null,
        },
        select: crmPeerSelect,
      });
      await recordManualAttach();
      return created;
    }

    const data = this.changedFields(existing, dto);
    if (!Object.keys(data).length) {
      await recordManualAttach();
      return existing;
    }
    const updated = await tx.telegramCrmPeer.update({
      where: { id: existing.id },
      data,
      select: crmPeerSelect,
    });
    if (data.contactId !== undefined) {
      await tx.telegramCrmConversation.updateMany({
        where: {
          workspaceId,
          telegramCrmPeerId: existing.id,
          ...(data.contactId === null ? { contactId: { not: null } } : { OR: [{ contactId: null }, { contactId: { not: data.contactId } }] }),
        },
        data: { contactId: data.contactId, audienceReconcilePending: data.contactId !== null, audienceReconcileRetryAt: null },
      });
    }
    await recordManualAttach();
    return updated;
  }

  private changedFields(existing: PeerRow, dto: UpsertCrmPeerDto) {
    const candidates: Partial<
      Pick<
        PeerRow,
        'contactId' | 'username' | 'firstName' | 'lastName' | 'photoUrl'
      >
    > = {
      ...(dto.contactId === undefined ? {} : { contactId: dto.contactId }),
      ...(dto.username === undefined
        ? {}
        : { username: this.username(dto.username) }),
      ...(dto.firstName === undefined ? {} : { firstName: dto.firstName }),
      ...(dto.lastName === undefined ? {} : { lastName: dto.lastName }),
      ...(dto.photoUrl === undefined ? {} : { photoUrl: dto.photoUrl }),
    };
    return Object.fromEntries(
      Object.entries(candidates).filter(
        ([key, value]) => existing[key as keyof PeerRow] !== value,
      ),
    ) as PeerChanges;
  }

  private async requireContact(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    contactId: string | null | undefined,
  ) {
    if (!contactId) return;
    const contact = await tx.telegramAdvertiser.findFirst({
      where: { id: contactId, workspaceId },
      select: { id: true },
    });
    if (!contact)
      throw new BadRequestException('CRM Contact is not in workspace');
  }

  private username(value: string | null | undefined) {
    return value?.trim().replace(/^@+/, '').toLowerCase() || null;
  }
}
