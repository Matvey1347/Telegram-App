import {
  BadRequestException,
  ForbiddenException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  Prisma,
  TelegramAdvertiserContactType,
  TelegramCrmContactStage,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import {
  CreateCrmContactDto,
  CreateCrmTagDto,
  SetCrmReplyAlertMuteDto,
  UpdateCrmContactDto,
  SetCrmContactTagsDto,
} from './telegram-crm.dto';
import { crmContactSelect, mapCrmContact } from './telegram-crm-contact.mapper';
import { TelegramCrmInternalNotificationProjector } from './telegram-crm-internal-notification-projector.service';
import { loadCrmReplySummaries } from './telegram-crm-reply-summary';
import { ResponseCacheService } from '../../../common/response-cache.service';
import {
  crmTagSelect,
  mapCrmTag,
  CRM_VISIBLE_TAG_WHERE,
} from './telegram-crm-system-tags.service';
import { TelegramCrmEventHub } from './telegram-crm-event-hub.service';
import { findCanonicalAdvertiser } from './telegram-advertiser-identity-resolver';

@Injectable()
export class TelegramCrmContactCommandService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly notifications: TelegramCrmInternalNotificationProjector,
    @Optional() private readonly responseCache?: ResponseCacheService,
    @Optional() private readonly events?: TelegramCrmEventHub,
  ) {}

  async createTag(userId: string, dto: CreateCrmTagDto) {
    const access = await this.writeContext(userId);
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Tag name is required');
    const tag = await this.prisma.telegramAdvertiserTag.upsert({
      where: { workspaceId_name: { workspaceId: access.workspaceId, name } },
      create: {
        workspaceId: access.workspaceId,
        name,
        color: dto.color ?? null,
        emoji: dto.emoji ?? null,
        position: 1000,
      },
      update: {},
      select: crmTagSelect,
    });
    this.responseCache?.clearWorkspacePath(
      access.workspaceId,
      '/telegram-crm/contacts',
    );
    return mapCrmTag(tag);
  }

  async updateTag(userId: string, id: string, dto: CreateCrmTagDto) {
    await this.authorization.require(userId, 'adSales.crm.editAny');
    const { workspaceId } = await this.writeContext(userId);
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Tag name is required');
    try {
      const tag = await this.prisma.telegramAdvertiserTag.update({
        where: { id, workspaceId, systemKey: null },
        data: { name, color: dto.color, emoji: dto.emoji },
        select: crmTagSelect,
      });
      this.responseCache?.clearWorkspacePath(workspaceId, '/telegram-crm/contacts');
      return mapCrmTag(tag);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2025') throw new NotFoundException('Editable tag not found');
        if (error.code === 'P2002') throw new ConflictException('A tag with this name already exists');
      }
      throw error;
    }
  }

  async setTags(userId: string, contactId: string, dto: SetCrmContactTagsDto) {
    const contact = await this.requireWritableContact(userId, contactId);
    const tagIds = [...new Set(dto.tagIds)];
    const tags = tagIds.length
      ? await this.prisma.telegramAdvertiserTag.findMany({
          where: {
            id: { in: tagIds },
            workspaceId: contact.workspaceId,
            ...CRM_VISIBLE_TAG_WHERE,
          },
          select: { id: true },
        })
      : [];
    if (tags.length !== tagIds.length) {
      throw new BadRequestException(
        'One or more tags are invalid or managed automatically',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.telegramAdvertiserTagAssignment.deleteMany({
        where: {
          workspaceId: contact.workspaceId,
          advertiserId: contact.id,
          tagId: { notIn: tagIds },
          tag: {
            ...CRM_VISIBLE_TAG_WHERE,
          },
        },
      });
      if (tagIds.length) {
        await tx.telegramAdvertiserTagAssignment.createMany({
          data: tagIds.map((tagId) => ({
            workspaceId: contact.workspaceId,
            advertiserId: contact.id,
            tagId,
            assignedByUserId: userId,
          })),
          skipDuplicates: true,
        });
      }
    });
    const assigned = await this.prisma.telegramAdvertiserTag.findMany({
      where: {
        workspaceId: contact.workspaceId,
        ...CRM_VISIBLE_TAG_WHERE,
        advertisers: { some: { advertiserId: contact.id } },
      },
      orderBy: [{ position: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      select: crmTagSelect,
    });
    this.responseCache?.clearWorkspacePath(
      contact.workspaceId,
      '/telegram-crm/contacts',
    );
    return assigned.map((tag) => mapCrmTag(tag));
  }

  async create(userId: string, dto: CreateCrmContactDto) {
    const access = await this.writeContext(userId);
    const ownerMemberId = await this.resolveCreateOwner(
      userId,
      access.workspaceId,
      access.memberId,
      dto.ownerMemberId,
    );
    const telegramUsername = this.username(dto.telegramUsername);
    const existing = await findCanonicalAdvertiser(
      this.prisma.telegramAdvertiser,
      {
        workspaceId: access.workspaceId,
        username: telegramUsername,
        phone: dto.phone?.trim() || null,
        email: dto.email?.trim().toLowerCase() || null,
        displayName: dto.displayName,
      },
    );
    if (existing) {
      const row = await this.prisma.telegramAdvertiser.findUniqueOrThrow({
        where: { id: existing.id },
        select: crmContactSelect,
      });
      return mapCrmContact(row);
    }
    const row = await this.prisma.telegramAdvertiser.create({
      data: {
        workspaceId: access.workspaceId,
        displayName: this.requiredText(dto.displayName, 'Display name'),
        companyName: dto.companyName ?? null,
        telegramUsername,
        phone: dto.phone ?? null,
        email: dto.email?.toLowerCase() ?? null,
        website: dto.website ?? null,
        description: dto.description ?? null,
        source: dto.source ?? null,
        stage: dto.stage ?? TelegramCrmContactStage.NEW,
        ownerMemberId,
        createdByUserId: userId,
        nextContactAt: dto.nextContactAt ? new Date(dto.nextContactAt) : null,
        archivedAt: null,
        ...(telegramUsername
          ? {
              contacts: {
                create: {
                  workspaceId: access.workspaceId,
                  type: TelegramAdvertiserContactType.TELEGRAM_USERNAME,
                  value: telegramUsername,
                  normalizedValue: telegramUsername,
                  label: 'Telegram',
                  isPrimary: true,
                },
              },
            }
          : {}),
      },
      select: crmContactSelect,
    });
    return mapCrmContact(row);
  }

  async update(userId: string, contactId: string, dto: UpdateCrmContactDto) {
    const existing = await this.requireWritableContact(userId, contactId);
    if (dto.avatarIconId) {
      const icon = await this.prisma.icon.findFirst({
        where: {
          id: dto.avatarIconId,
          OR: [{ workspaceId: existing.workspaceId }, { workspaceId: null }],
        },
        select: { id: true },
      });
      if (!icon) throw new NotFoundException('Avatar icon not found');
    }
    if (dto.ownerMemberId !== undefined) {
      await this.requireOwnerInWorkspace(
        existing.workspaceId,
        dto.ownerMemberId,
      );
      if (
        !(await this.authorization.can(userId, 'adSales.crm.editAny')) &&
        dto.ownerMemberId !== existing.ownerMemberId
      ) {
        throw new ForbiddenException(
          'Changing Contact ownership requires edit-all permission',
        );
      }
    }
    const data: Prisma.TelegramAdvertiserUpdateInput = {
      ...(dto.manualSalesStatus !== undefined ? { manualSalesStatus: dto.manualSalesStatus, salesStatusChangedAt: new Date() } : {}),
      ...(dto.displayName === undefined
        ? {}
        : { displayName: this.requiredText(dto.displayName, 'Display name') }),
      ...(dto.companyName === undefined
        ? {}
        : { companyName: dto.companyName }),
      ...(dto.telegramUsername === undefined
        ? {}
        : { telegramUsername: this.username(dto.telegramUsername) }),
      ...(dto.phone === undefined ? {} : { phone: dto.phone }),
      ...(dto.email === undefined
        ? {}
        : { email: dto.email?.toLowerCase() ?? null }),
      ...(dto.website === undefined ? {} : { website: dto.website }),
      ...(dto.description === undefined
        ? {}
        : { description: dto.description }),
      ...(dto.source === undefined ? {} : { source: dto.source }),
      ...(dto.stage === undefined
        ? {}
        : {
            stage: dto.stage,
            archivedAt: null,
          }),
      ...(dto.ownerMemberId === undefined
        ? {}
        : {
            ownerMember: {
              connect: dto.ownerMemberId
                ? { id: dto.ownerMemberId }
                : undefined,
              disconnect: dto.ownerMemberId === null,
            },
          }),
      ...(dto.avatarIconId === undefined
        ? {}
        : {
            avatarIcon: dto.avatarIconId
              ? { connect: { id: dto.avatarIconId } }
              : { disconnect: true },
          }),
      ...(dto.nextContactAt === undefined
        ? {}
        : {
            nextContactAt: dto.nextContactAt
              ? new Date(dto.nextContactAt)
              : null,
          }),
    };
    if (!Object.keys(data).length) throw new BadRequestException('No changes');
    const update = (tx: Prisma.TransactionClient) =>
      tx.telegramAdvertiser.update({
        where: { id: existing.id },
        data,
        select: crmContactSelect,
      });
    const ownerChanged =
      dto.ownerMemberId !== undefined &&
      dto.ownerMemberId !== existing.ownerMemberId;
    let invalidatedMemberIds: string[] = [];
    const row = ownerChanged
      ? await this.prisma.$transaction(async (tx) => {
          const updated = await update(tx);
          invalidatedMemberIds =
            await this.notifications.contactVisibilityChanged(
              tx,
              existing.workspaceId,
              existing.id,
            );
          return updated;
        })
      : await update(this.prisma);
    if (invalidatedMemberIds.length) {
      this.notifications.invalidateVisibility(
        existing.workspaceId,
        invalidatedMemberIds,
      );
    }
    if (dto.manualSalesStatus !== undefined) {
      this.events?.emit({
        type: 'contact.updated',
        workspaceId: existing.workspaceId,
        contactId: row.id,
        ownerMemberId: row.ownerMemberId,
        occurredAt: row.updatedAt.toISOString(),
        manualSalesStatus: row.manualSalesStatus,
        salesStatusChangedAt: row.salesStatusChangedAt?.toISOString(),
      });
    }
    // Contact list/detail GETs are response-cached. Without clearing them an
    // ownership update appears to save successfully but the next card/detail
    // read can still return the old unassigned owner.
    this.responseCache?.clearWorkspacePath(
      existing.workspaceId,
      '/telegram-crm/contacts',
    );
    return mapCrmContact(row);
  }

  archive(userId: string, contactId: string) {
    return this.setArchiveState(userId, contactId, true);
  }

  restore(userId: string, contactId: string) {
    return this.setArchiveState(userId, contactId, false);
  }

  async setReplyAlertMuted(
    userId: string,
    contactId: string,
    dto: SetCrmReplyAlertMuteDto,
  ) {
    const existing = await this.requireWritableContact(userId, contactId);
    const contact = await this.prisma.telegramAdvertiser.update({
      where: { id: existing.id },
      data: { replyAlertMutedAt: dto.muted ? new Date() : null },
      select: { id: true, replyAlertMutedAt: true },
    });
    const summaries = await loadCrmReplySummaries(
      this.prisma,
      existing.workspaceId,
      [contact],
    );
    this.responseCache?.clearWorkspacePath(
      existing.workspaceId,
      '/telegram-crm/contacts',
    );
    return {
      replySummary: summaries.get(contact.id) ?? {
        hasTelegramConversation: false,
        status: 'NONE' as const,
        inboundMessageCount: 0,
        outboundMessageCount: 0,
        countsComplete: false,
        unreadCount: 0,
        muted: false,
      },
    };
  }

  private async setArchiveState(
    userId: string,
    contactId: string,
    archived: boolean,
  ) {
    const existing = await this.requireWritableContact(userId, contactId);
    const row = await this.prisma.telegramAdvertiser.update({
      where: { id: existing.id },
      data: {
        stage: archived
          ? TelegramCrmContactStage.ANOTHER
          : TelegramCrmContactStage.LEAD,
        archivedAt: archived ? (existing.archivedAt ?? new Date()) : null,
      },
      select: crmContactSelect,
    });
    return mapCrmContact(row);
  }

  private async writeContext(userId: string) {
    await this.authorization.require(userId, 'adSales.crm.view');
    const access = await this.authorization.context(userId);
    if (
      !(await this.authorization.can(userId, 'adSales.crm.editOwn')) &&
      !(await this.authorization.can(userId, 'adSales.crm.editAny'))
    ) {
      throw new ForbiddenException('Insufficient CRM edit permission');
    }
    return access;
  }

  private async requireWritableContact(userId: string, contactId: string) {
    const access = await this.writeContext(userId);
    const row = await this.prisma.telegramAdvertiser.findFirst({
      where: { id: contactId, workspaceId: access.workspaceId },
      select: {
        id: true,
        workspaceId: true,
        ownerMemberId: true,
        archivedAt: true,
      },
    });
    if (!row) throw new NotFoundException('CRM Contact not found');
    await this.authorization.requireOwnOrAny(
      userId,
      { assignedMemberId: row.ownerMemberId },
      'adSales.crm.editOwn',
      'adSales.crm.editAny',
    );
    return row;
  }

  private async resolveCreateOwner(
    userId: string,
    workspaceId: string,
    memberId: string,
    requested: string | null | undefined,
  ) {
    const canEditAny = await this.authorization.can(
      userId,
      'adSales.crm.editAny',
    );
    if (!canEditAny) {
      if (requested && requested !== memberId) {
        throw new ForbiddenException(
          'Creating a Contact for another owner requires edit-all permission',
        );
      }
      return memberId;
    }
    await this.requireOwnerInWorkspace(workspaceId, requested);
    return requested ?? null;
  }

  private async requireOwnerInWorkspace(
    workspaceId: string,
    ownerMemberId: string | null | undefined,
  ) {
    if (!ownerMemberId) return;
    const owner = await this.prisma.workspaceMember.findFirst({
      where: { id: ownerMemberId, workspaceId },
      select: { id: true },
    });
    if (!owner)
      throw new BadRequestException('Contact owner is not in workspace');
  }

  private requiredText(value: string, label: string) {
    const normalized = value.trim();
    if (!normalized) throw new BadRequestException(`${label} is required`);
    return normalized;
  }

  private username(value: string | null | undefined) {
    return value?.trim().replace(/^@+/, '').toLowerCase() || null;
  }
}
