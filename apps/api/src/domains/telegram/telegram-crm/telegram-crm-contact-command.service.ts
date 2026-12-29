import { assignLeadsInternalTag } from './telegram-crm-leads-internal-tag';
import { lockCrmTagSettings } from './telegram-crm-system-tags.service';
import {
  BadRequestException,
  ForbiddenException,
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
  SetCrmReplyAlertMuteDto,
  UpdateCrmContactDto,
} from './telegram-crm.dto';
import { crmContactSelect, mapCrmContact } from './telegram-crm-contact.mapper';
import { TelegramCrmInternalNotificationProjector } from './telegram-crm-internal-notification-projector.service';
import { loadCrmReplySummaries } from './telegram-crm-reply-summary';
import { ResponseCacheService } from '../../../common/response-cache.service';
import {
  requireCrmWriteContext,
  requireWritableCrmContact,
} from './telegram-crm-contact-write-access';
import { TelegramCrmEventHub } from './telegram-crm-event-hub.service';
import { findCanonicalAdvertiser } from './telegram-advertiser-identity-resolver';
import { requireSharedStatusChoice, retryCrmDeadlock } from './telegram-crm-shared-status';

@Injectable()
export class TelegramCrmContactCommandService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly notifications: TelegramCrmInternalNotificationProjector,
    @Optional() private readonly responseCache?: ResponseCacheService,
    @Optional() private readonly events?: TelegramCrmEventHub,
  ) {}

  async create(userId: string, dto: CreateCrmContactDto) {
    const access = await requireCrmWriteContext(this.authorization, userId);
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
    const existing = await requireWritableCrmContact(
      this.prisma,
      this.authorization,
      userId,
      contactId,
    );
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
    let tagsChanged = false;
    const update = async (tx: Prisma.TransactionClient) => {
      if (dto.manualSalesStatus !== undefined) {
        const leads = dto.manualSalesStatus === 'LEADS';
        // The tag lock goes before row locks, the tag itself after them.
        if (leads) await lockCrmTagSettings(tx, existing.workspaceId);
        await requireSharedStatusChoice(tx, existing.workspaceId, existing.id);
        if (leads) tagsChanged = await assignLeadsInternalTag(tx, existing.workspaceId, { contactId: existing.id });
      }
      return tx.telegramAdvertiser.update({
        where: { id: existing.id },
        data,
        select: crmContactSelect,
      });
    };
    const ownerChanged =
      dto.ownerMemberId !== undefined &&
      dto.ownerMemberId !== existing.ownerMemberId;
    let invalidatedMemberIds: string[] = [];
    const row = ownerChanged
      ? await retryCrmDeadlock(() => this.prisma.$transaction(async (tx) => {
          const updated = await update(tx);
          invalidatedMemberIds =
            await this.notifications.contactVisibilityChanged(
              tx,
              existing.workspaceId,
              existing.id,
            );
          return updated;
        }))
      : dto.manualSalesStatus !== undefined
        ? await retryCrmDeadlock(() => this.prisma.$transaction(update))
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
        tagsChanged,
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
    const existing = await requireWritableCrmContact(
      this.prisma,
      this.authorization,
      userId,
      contactId,
    );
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
    const existing = await requireWritableCrmContact(
      this.prisma,
      this.authorization,
      userId,
      contactId,
    );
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
