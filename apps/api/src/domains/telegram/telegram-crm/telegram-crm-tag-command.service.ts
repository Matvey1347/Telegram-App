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
import { CreateCrmTagDto, SetCrmContactTagsDto } from './telegram-crm.dto';
import {
  crmTagSelect,
  lockCrmTagSettings,
  mapCrmTag,
  CRM_VISIBLE_TAG_WHERE,
} from './telegram-crm-system-tags.service';
import {
  requireCrmWriteContext,
  requireWritableCrmContact,
} from './telegram-crm-contact-write-access';

@Injectable()
export class TelegramCrmTagCommandService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
    @Optional() private readonly responseCache?: ResponseCacheService,
  ) {}

  async createTag(userId: string, dto: CreateCrmTagDto) {
    const access = await requireCrmWriteContext(this.authorization, userId);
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
    const { workspaceId } = await requireCrmWriteContext(
      this.authorization,
      userId,
    );
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Tag name is required');
    try {
      const tag = await this.prisma.telegramAdvertiserTag.update({
        where: { id, workspaceId, systemKey: null },
        data: { name, color: dto.color, emoji: dto.emoji },
        select: crmTagSelect,
      });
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

  async setTags(userId: string, contactId: string, dto: SetCrmContactTagsDto) {
    const contact = await requireWritableCrmContact(
      this.prisma,
      this.authorization,
      userId,
      contactId,
    );
    const tagIds = [...new Set(dto.tagIds)];
    await this.prisma.$transaction(async (tx) => {
      await lockCrmTagSettings(tx, contact.workspaceId);
      const tags = tagIds.length
        ? await tx.telegramAdvertiserTag.findMany({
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
}
