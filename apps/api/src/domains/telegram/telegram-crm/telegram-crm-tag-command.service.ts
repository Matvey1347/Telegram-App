import { INTERNAL_AUDIENCE_TAG, isInternalAudienceTag } from './telegram-crm-leads-internal-tag';
import { AUDIENCE_TAG_WHERE, audienceSide } from './telegram-crm-audience-tag';
import { enqueueAudienceBackfill } from './telegram-crm-audience-backfill-enqueue';
import { wakeAudienceBackfill } from './telegram-crm-audience-backfill-wake';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ResponseCacheService } from '../../../common/response-cache.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { SetCrmConversationTagsDto } from './telegram-crm-inbox-conversations.dto';
import { TelegramCrmEventHub } from './telegram-crm-event-hub.service';
import { CreateCrmTagDto, SetCrmContactTagsDto } from './telegram-crm.dto';
import {
  crmTagSelect,
  lockCrmTagSettings,
  mapCrmTag,
  CRM_VISIBLE_TAG_WHERE,
} from './telegram-crm-system-tags.service';
import {
  crmConversationWriteScope,
  requireCrmWriteContext,
  requireWritableCrmContact,
} from './telegram-crm-contact-write-access';

function exclusiveAudience<
  T extends {
    id: string;
    name: string;
    audienceKey: string | null;
    systemKey: string | null;
  },
>(tags: T[], current: Set<string>) {
  const internal = tags.filter((tag) => audienceSide(tag) === 'внут');
  const external = tags.filter((tag) => audienceSide(tag) === 'внеш');
  if (!internal.length || !external.length) return tags;
  const newInternal = internal.some((tag) => !current.has(tag.id));
  const newExternal = external.some((tag) => !current.has(tag.id));
  if (newInternal === newExternal)
    throw new BadRequestException('Select only one audience tag');
  const removeSide = newInternal ? 'внеш' : 'внут';
  return tags.filter((tag) => audienceSide(tag) !== removeSide);
}

@Injectable()
export class TelegramCrmTagCommandService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
    @Optional() private readonly responseCache?: ResponseCacheService,
    @Optional() private readonly events?: TelegramCrmEventHub,
  ) {}

  async createTag(userId: string, dto: CreateCrmTagDto) {
    const access = await requireCrmWriteContext(this.authorization, userId);
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Tag name is required');
    let queued = false;
    const tag = await this.prisma.$transaction(async (tx) => {
      const { workspaceId } = access;
      await lockCrmTagSettings(tx, workspaceId);
      const created = await tx.telegramAdvertiserTag.createMany({
        data: {
          workspaceId,
          name,
          color: dto.color ?? null,
          emoji: dto.emoji ?? null,
          position: 1000,
        },
        skipDuplicates: true,
      });
      if (created.count && ['внут', 'внеш'].includes(name.toLowerCase())) queued = await enqueueAudienceBackfill(tx, workspaceId);
      return tx.telegramAdvertiserTag.findFirstOrThrow({
        where: { workspaceId, name, systemKey: null },
        select: crmTagSelect,
      });
    });
    if (queued) wakeAudienceBackfill();
    this.responseCache?.clearWorkspacePath(
      access.workspaceId,
      '/telegram-crm/contacts',
    );
    return mapCrmTag(tag);
  }

  async updateTag(userId: string, id: string, dto: CreateCrmTagDto) {
    await this.authorization.require(userId, 'adSales.crm.editAny');
    const { workspaceId } = await requireCrmWriteContext(
      this.authorization,
      userId,
    );
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Tag name is required');
    let queued = false;
    try {
      const requestedSide = name.toLowerCase();
      const update = (db: Prisma.TransactionClient | PrismaService) =>
        db.telegramAdvertiserTag.update({
          where: { id, workspaceId, systemKey: null },
          data: { name, color: dto.color, emoji: dto.emoji },
          select: crmTagSelect,
      });
      const tag =
        requestedSide === 'внут' || requestedSide === 'внеш'
          ? await this.prisma.$transaction(async (tx) => {
              await lockCrmTagSettings(tx, workspaceId);
              const current = await tx.telegramAdvertiserTag.findFirst({
                where: { id, workspaceId, systemKey: null },
                select: { name: true, audienceKey: true, systemKey: true },
              });
              if (current && audienceSide(current) !== requestedSide) {
                const [contact, dialog] = await Promise.all([
                  tx.telegramAdvertiserTagAssignment.findFirst({
                    where: { workspaceId, tagId: id },
                    select: { tagId: true },
                  }),
                  tx.telegramCrmConversationTagAssignment.findFirst({
                    where: { workspaceId, tagId: id },
                    select: { tagId: true },
                  }),
                ]);
                if (current.audienceKey || contact || dialog)
                  throw new ConflictException(
                    'An assigned tag cannot be renamed to an audience tag',
                  );
              }
              const updated = await update(tx);
              if (current && audienceSide(current) !== requestedSide) queued = await enqueueAudienceBackfill(tx, workspaceId);
              return updated;
            })
          : await update(this.prisma);
      if (queued) wakeAudienceBackfill();
      this.responseCache?.clearWorkspacePath(
        workspaceId,
        '/telegram-crm/contacts',
      );
      return mapCrmTag(tag);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2025')
          throw new NotFoundException('Editable tag not found');
        if (error.code === 'P2002')
          throw new ConflictException('A tag with this name already exists');
      }
      throw error;
    }
  }

  async deleteTag(userId: string, id: string) {
    const { workspaceId } = await this.authorization.require(
      userId,
      'adSales.crm.editAny',
    );
    await this.authorization.require(userId, 'adSales.crm.view');
    try {
      await this.prisma.$transaction(async (tx) => {
        await lockCrmTagSettings(tx, workspaceId);
        const candidate = await tx.telegramAdvertiserTag.findFirst({ where: { id, workspaceId, systemKey: null }, select: { name: true, audienceKey: true, systemKey: true } });
        if (isInternalAudienceTag(candidate)) {
          const [contacts, conversations] = await Promise.all([
            tx.telegramAdvertiser.findFirst({ where: { workspaceId, manualSalesStatus: 'LEADS' }, select: { id: true } }),
            tx.telegramCrmConversation.findFirst({ where: { workspaceId, contactId: null, manualSalesStatus: 'LEADS' }, select: { id: true } }),
          ]);
          if (contacts || conversations) throw new ConflictException('Internal tag is required for leads');
        }
        const { audienceKey } = await tx.telegramAdvertiserTag.delete({
          where: { id, workspaceId, systemKey: null },
          select: { audienceKey: true },
        });
        if (audienceKey) {
          await tx.telegramAdCrmWorkspaceSettings.upsert({
            where: { workspaceId },
            create: { workspaceId, disabledAudienceTagKeys: [audienceKey] },
            update: { disabledAudienceTagKeys: { push: audienceKey } },
          });
        }
        await tx.$executeRaw`
          UPDATE "TelegramAdCrmWorkspaceSettings"
          SET "importTagIds" = array_remove("importTagIds", ${id})
          WHERE "workspaceId" = ${workspaceId} AND ${id} = ANY("importTagIds")
        `;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      )
        return;
      throw error;
    }
    this.responseCache?.clearWorkspacePath(
      workspaceId,
      '/telegram-crm/contacts',
    );
  }

  /** Adds tags and keeps every tag the chat has at this moment. */
  addConversationTags(userId: string, conversationId: string, dto: SetCrmConversationTagsDto) {
    return this.setConversationTags(userId, conversationId, dto, true);
  }

  async setConversationTags(userId: string, conversationId: string, dto: SetCrmConversationTagsDto, keep = false) {
    const { workspaceId, ownerMemberId } = await crmConversationWriteScope(this.authorization, userId);
    let tagIds = [...new Set(dto.tagIds)];
    const result = await this.prisma.$transaction(async (tx) => {
      const conversation = await tx.telegramCrmConversation.findFirst({
        where: { id: conversationId, workspaceId, ...(ownerMemberId ? { contact: { ownerMemberId } } : {}) },
        select: { contactId: true, contact: { select: { ownerMemberId: true } } },
      });
      if (!conversation) throw new NotFoundException('CRM conversation not found');
      if (conversation.contactId) {
        return { kind: 'linked' as const, contactId: conversation.contactId, ownerMemberId: conversation.contact?.ownerMemberId ?? null };
      }
      await lockCrmTagSettings(tx, workspaceId);
      const [unlinked] = await tx.$queryRaw<Array<{ id: string; manualSalesStatus: string | null }>>
        `SELECT "id", "manualSalesStatus" FROM "TelegramCrmConversation"
          WHERE "id" = ${conversationId} AND "workspaceId" = ${workspaceId} AND "contactId" IS NULL
          FOR UPDATE`;
      if (!unlinked) throw new ConflictException('CRM conversation was linked to a contact');
      let tags = tagIds.length
        ? await tx.telegramAdvertiserTag.findMany({
        where: { workspaceId, id: { in: tagIds }, systemKey: null },
        orderBy: [{ position: 'asc' }, { name: 'asc' }, { id: 'asc' }],
        select: crmTagSelect,
      }) : [];
      if (tags.length !== tagIds.length) {
        throw new BadRequestException('One or more tags are invalid or managed automatically');
      }
      const previous = await tx.telegramCrmConversationTagAssignment.findMany({
        where: { workspaceId, conversationId },
        select: { tagId: true, assignedByUserId: true, tag: { select: crmTagSelect } },
      });
      if (dto.audienceSelectionChanged === false) {
        tags = [...tags.filter((tag) => !audienceSide(tag)), ...previous.filter(({ tag }) => audienceSide(tag)).map(({ tag }) => tag)];
        tagIds = tags.map((tag) => tag.id);
      }
      if ((!keep && dto.audienceSelectionChanged === true) || (keep && tags.some((tag) => audienceSide(tag)))) {
        await tx.telegramCrmConversation.updateMany({
          where: { id: conversationId, workspaceId, contactId: null },
          data: { audienceSuppressed: !tags.some((tag) => audienceSide(tag)) },
        });
      }
      const currentIds = new Set(previous.map(({ tagId }) => tagId));
      tags = exclusiveAudience(tags, currentIds);
      const selectedIds = new Set(tags.map((tag) => tag.id));
      tagIds = tagIds.filter((id) => selectedIds.has(id));
      const desired = new Set(tagIds);
      const current = new Set(previous.map(({ tagId }) => tagId));
      const assignsExternal = tags.some((tag) => audienceSide(tag) === 'внеш');
      const assignsInternal = tags.some(isInternalAudienceTag);
      const remove = previous
        .filter(
          ({ tagId, tag }) =>
            (assignsExternal && isInternalAudienceTag(tag)) ||
            (assignsInternal && audienceSide(tag) === 'внеш') ||
            (!keep &&
              !desired.has(tagId) &&
              !(
                unlinked.manualSalesStatus === 'LEADS' &&
                isInternalAudienceTag(tag)
              )),
        )
        .map(({ tagId }) => tagId);
      const append = tagIds.filter((tagId) => !current.has(tagId));
      if (remove.length) {
        await tx.telegramCrmConversationTagAssignment.deleteMany({
          where: { workspaceId, conversationId, tagId: { in: remove } },
        });
      }
      if (append.length) {
        await tx.telegramCrmConversationTagAssignment.createMany({
          data: append.map((tagId) => ({ workspaceId, conversationId, tagId, assignedByUserId: userId, ...(audienceSide(tags.find((tag) => tag.id === tagId)) ? { audienceSource: 'MANUAL' } : {}) })),
          skipDuplicates: true,
        });
      }
      const manuallySelectedExisting = dto.audienceSelectionChanged === false ? [] : previous
        .filter(({ tagId, assignedByUserId }) => tagIds.includes(tagId) && assignedByUserId === null)
        .map(({ tagId }) => tagId);
      if (manuallySelectedExisting.length) await tx.telegramCrmConversationTagAssignment.updateMany({
        where: { workspaceId, conversationId, tagId: { in: manuallySelectedExisting }, assignedByUserId: null },
        data: { assignedByUserId: userId, audienceSource: 'MANUAL' },
      });
      const assigned = keep || previous.some(({ tagId }) => !desired.has(tagId) && !remove.includes(tagId))
        ? await tx.telegramAdvertiserTag.findMany({
            where: { workspaceId, id: { in: [...new Set([...current, ...tagIds])].filter((id) => !remove.includes(id)) }, systemKey: null },
            orderBy: [{ position: 'asc' }, { name: 'asc' }, { id: 'asc' }],
            select: crmTagSelect,
          })
        : tags;
      return { kind: 'dialog' as const, tags: assigned.map((tag) => mapCrmTag(tag)), changed: Boolean(remove.length || append.length) };
    });
    const assignment = result.kind === 'linked'
      ? await this.setTags(userId, result.contactId, dto, keep)
      : result.tags;
    if (result.kind === 'linked' || result.changed) {
      this.events?.emit({
        type: 'conversation.metadataChanged',
        workspaceId,
        conversationId,
        ownerMemberId: result.kind === 'linked' ? result.ownerMemberId ?? null : null,
        occurredAt: new Date().toISOString(),
        tags: assignment,
      });
    }
    return assignment;
  }

  async setTags(userId: string, contactId: string, dto: SetCrmContactTagsDto, keep = false) {
    const contact = await requireWritableCrmContact(
      this.prisma,
      this.authorization,
      userId,
      contactId,
    );
    let tagIds = [...new Set(dto.tagIds)];
    await this.prisma.$transaction(async (tx) => {
      await lockCrmTagSettings(tx, contact.workspaceId);
      let tags = tagIds.length
        ? await tx.telegramAdvertiserTag.findMany({
            where: {
              id: { in: tagIds },
              workspaceId: contact.workspaceId,
              ...CRM_VISIBLE_TAG_WHERE,
            },
            select: {
              id: true,
              name: true,
              audienceKey: true,
              systemKey: true,
            },
          })
        : [];
      if (tags.length !== tagIds.length) {
        throw new BadRequestException(
          'One or more tags are invalid or managed automatically',
        );
      }
      if (dto.audienceSelectionChanged === false) {
        const existingAudience = await tx.telegramAdvertiserTagAssignment.findMany({
          where: { workspaceId: contact.workspaceId, advertiserId: contact.id, tag: AUDIENCE_TAG_WHERE },
          select: { tagId: true, tag: { select: { name: true, audienceKey: true, systemKey: true } } },
        });
        tags = [...tags.filter((tag) => !audienceSide(tag)), ...existingAudience.map(({ tagId, tag }) => ({ id: tagId, ...tag }))];
        tagIds = tags.map((tag) => tag.id);
      }
      if ((!keep && dto.audienceSelectionChanged === true) || (keep && tags.some((tag) => audienceSide(tag)))) {
        await tx.telegramAdvertiser.updateMany({
          where: { id: contact.id, workspaceId: contact.workspaceId },
          data: { audienceSuppressed: !tags.some((tag) => audienceSide(tag)) },
        });
      }
      let internal = tags.find(isInternalAudienceTag);
      let external = tags.find((tag) => audienceSide(tag) === 'внеш');
      if (internal || external) {
        const previous = await tx.telegramAdvertiserTagAssignment.findMany({
          where: { workspaceId: contact.workspaceId, advertiserId: contact.id },
          select: {
            tagId: true,
            assignedByUserId: true,
            tag: { select: { name: true, audienceKey: true, systemKey: true } },
          },
        });
        const selected = exclusiveAudience(
          tags,
          new Set(previous.map(({ tagId }) => tagId)),
        );
        const selectedIds = new Set(selected.map((tag) => tag.id));
        tagIds = tagIds.filter((id) => selectedIds.has(id));
        const manuallySelectedExisting = dto.audienceSelectionChanged === false ? [] : previous
          .filter(({ tagId, assignedByUserId }) => tagIds.includes(tagId) && assignedByUserId === null)
          .map(({ tagId }) => tagId);
        if (manuallySelectedExisting.length) await tx.telegramAdvertiserTagAssignment.updateMany({
          where: { workspaceId: contact.workspaceId, advertiserId: contact.id, tagId: { in: manuallySelectedExisting }, assignedByUserId: null },
          data: { assignedByUserId: userId, audienceSource: 'MANUAL' },
        });
        internal = selected.find(isInternalAudienceTag);
        external = selected.find((tag) => audienceSide(tag) === 'внеш');
        const opposite = previous
          .filter(({ tag }) =>
            external
              ? isInternalAudienceTag(tag)
              : internal && audienceSide(tag) === 'внеш',
          )
          .map(({ tagId }) => tagId);
        if (opposite.length)
          await tx.telegramAdvertiserTagAssignment.deleteMany({
            where: {
              workspaceId: contact.workspaceId,
              advertiserId: contact.id,
              tagId: { in: opposite },
            },
          });
      }
      const state = !keep ? await tx.telegramAdvertiser.findFirst({ where: { id: contact.id, workspaceId: contact.workspaceId }, select: { manualSalesStatus: true } }) : null;
      // Kept by id: NOT over the nullable audienceKey would match no ordinary tag in SQL.
      const required =
        state?.manualSalesStatus === 'LEADS' && !external
        ? await tx.telegramAdvertiserTag.findMany({ where: { workspaceId: contact.workspaceId, ...INTERNAL_AUDIENCE_TAG }, select: { id: true } })
        : [];
      if (!keep) await tx.telegramAdvertiserTagAssignment.deleteMany({
        where: {
          workspaceId: contact.workspaceId,
          advertiserId: contact.id,
          tagId: { notIn: [...tagIds, ...required.map(({ id }) => id)] },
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
            audienceSource: audienceSide(tags.find((tag) => tag.id === tagId)) ? 'MANUAL' : null,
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
}
