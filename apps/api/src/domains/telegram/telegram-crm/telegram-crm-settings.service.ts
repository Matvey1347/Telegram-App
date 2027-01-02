import { BadRequestException, Injectable } from '@nestjs/common';
import {
  Prisma,
  TelegramAdPlacementStatus,
  TelegramAdSaleStatus,
} from '@prisma/client';
import type { CrmWorkspaceSettings } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramCrmAccountAccessService } from './telegram-crm-account-access.service';
import { UpdateCrmWorkspaceSettingsDto } from './telegram-crm.dto';
import { lockCrmTagSettings } from './telegram-crm-system-tags.service';
import { AUDIENCE_TAG_WHERE, audienceSide } from './telegram-crm-audience-tag';

const settingsSelect = {
  workspaceId: true,
  defaultCrmSenderAccountId: true,
  importTagIds: true,
  purchaseTagId: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.TelegramAdCrmWorkspaceSettingsSelect;

type SettingsRow = Prisma.TelegramAdCrmWorkspaceSettingsGetPayload<{
  select: typeof settingsSelect;
}>;

@Injectable()
export class TelegramCrmSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly accountAccess: TelegramCrmAccountAccessService,
  ) {}

  async get(userId: string) {
    const access = await this.authorization.require(userId, 'adSales.crm.view');
    const row = await this.prisma.telegramAdCrmWorkspaceSettings.findUnique({
      where: { workspaceId: access.workspaceId },
      select: settingsSelect,
    });
    return row ? this.map(row) : this.defaults(access.workspaceId);
  }

  async update(userId: string, dto: UpdateCrmWorkspaceSettingsDto) {
    if (
      dto.defaultCrmSenderAccountId === undefined &&
      dto.importTagIds === undefined &&
      dto.purchaseTagId === undefined
    ) {
      throw new BadRequestException('No CRM settings changes');
    }
    const access = await this.authorization.require(
      userId,
      'adSales.crm.editAny',
    );
    if (dto.defaultCrmSenderAccountId) {
      await this.accountAccess.requireUsableSender(
        access.workspaceId,
        dto.defaultCrmSenderAccountId,
      );
    }
    return this.prisma.$transaction(async (tx) => {
      await lockCrmTagSettings(tx, access.workspaceId);
      return this.updateSettings(tx, access.workspaceId, dto);
    });
  }

  private async updateSettings(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    dto: UpdateCrmWorkspaceSettingsDto,
  ) {
    const importTagIds = dto.importTagIds
      ? [...new Set(dto.importTagIds)]
      : undefined;
    if (importTagIds?.length) {
      const tags = await tx.telegramAdvertiserTag.findMany({
        where: {
          id: { in: importTagIds },
          workspaceId: workspaceId,
          systemKey: null,
        },
        select: { id: true },
      });
      if (tags.length !== importTagIds.length) {
        throw new BadRequestException(
          'Import tags must be Telegram folder tags',
        );
      }
    }
    const current = await tx.telegramAdCrmWorkspaceSettings.findUnique({
      where: { workspaceId: workspaceId },
      select: settingsSelect,
    });
    const effectiveImportTagIds = importTagIds ?? current?.importTagIds ?? [];
    let audiencePurchaseTag = false;
    if (dto.purchaseTagId) {
      if (!effectiveImportTagIds.includes(dto.purchaseTagId)) {
        throw new BadRequestException(
          'Purchase tag must be one of the import tags',
        );
      }
      const tag = await tx.telegramAdvertiserTag.findFirst({
        where: {
          id: dto.purchaseTagId,
          workspaceId: workspaceId,
          systemKey: null,
        },
        select: { id: true, name: true, audienceKey: true, systemKey: true },
      });
      if (!tag) throw new BadRequestException('Purchase tag is invalid');
      audiencePurchaseTag = audienceSide(tag) !== null;
    }
    if (
      current &&
      (dto.defaultCrmSenderAccountId === undefined ||
        current.defaultCrmSenderAccountId === dto.defaultCrmSenderAccountId) &&
      (dto.importTagIds === undefined ||
        arraysEqual(current.importTagIds, importTagIds!)) &&
      (dto.purchaseTagId === undefined ||
        current.purchaseTagId === dto.purchaseTagId)
    ) {
      return this.map(current);
    }
    const row = current
      ? await tx.telegramAdCrmWorkspaceSettings.update({
          where: { workspaceId: workspaceId },
          data: {
            ...(dto.defaultCrmSenderAccountId === undefined
              ? {}
              : { defaultCrmSenderAccountId: dto.defaultCrmSenderAccountId }),
            ...(importTagIds === undefined ? {} : { importTagIds }),
            ...(dto.purchaseTagId === undefined
              ? {}
              : { purchaseTagId: dto.purchaseTagId }),
          },
          select: settingsSelect,
        })
      : await tx.telegramAdCrmWorkspaceSettings.create({
          data: {
            workspaceId: workspaceId,
            defaultCrmSenderAccountId: dto.defaultCrmSenderAccountId ?? null,
            importTagIds: importTagIds ?? [],
            purchaseTagId: dto.purchaseTagId ?? null,
          },
          select: settingsSelect,
        });
    if (dto.purchaseTagId)
      await this.applyPurchaseTag(
        tx,
        workspaceId,
        dto.purchaseTagId,
        audiencePurchaseTag,
      );
    return this.map(row);
  }

  private defaults(workspaceId: string): CrmWorkspaceSettings {
    return {
      workspaceId,
      defaultCrmSenderAccountId: null,
      importTagIds: [],
      purchaseTagId: null,
      createdAt: null,
      updatedAt: null,
    };
  }

  private map(row: SettingsRow): CrmWorkspaceSettings {
    return {
      workspaceId: row.workspaceId,
      defaultCrmSenderAccountId: row.defaultCrmSenderAccountId,
      importTagIds: row.importTagIds,
      purchaseTagId: row.purchaseTagId,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async applyPurchaseTag(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    tagId: string,
    audienceTag: boolean,
  ) {
    const placements = await tx.telegramAdSalePlacement.findMany({
      where: {
        workspaceId,
        status: {
          notIn: [
            TelegramAdPlacementStatus.CANCELLED,
            TelegramAdPlacementStatus.MISSED,
          ],
        },
        sale: {
          advertiserId: { not: null },
          status: {
            in: [
              TelegramAdSaleStatus.RESERVED,
              TelegramAdSaleStatus.CONFIRMED,
              TelegramAdSaleStatus.IN_PROGRESS,
              TelegramAdSaleStatus.COMPLETED,
            ],
          },
        },
      },
      select: { sale: { select: { advertiserId: true } } },
    });
    let advertiserIds = [
      ...new Set(
        placements.flatMap((item) =>
          item.sale.advertiserId ? [item.sale.advertiserId] : [],
        ),
      ),
    ];
    if (!advertiserIds.length) return;
    if (audienceTag) {
      const existing = await tx.telegramAdvertiserTagAssignment.findMany({
        where: {
          workspaceId,
          advertiserId: { in: advertiserIds },
          tag: AUDIENCE_TAG_WHERE,
        },
        select: { advertiserId: true },
      });
      const tagged = new Set(existing.map(({ advertiserId }) => advertiserId));
      advertiserIds = advertiserIds.filter((id) => !tagged.has(id));
    }
    if (!advertiserIds.length) return;
    await tx.telegramAdvertiserTagAssignment.createMany({
      data: advertiserIds.map((advertiserId) => ({
        workspaceId,
        advertiserId,
        tagId,
      })),
      skipDuplicates: true,
    });
  }
}

const arraysEqual = (left: string[], right: string[]) =>
  left.length === right.length &&
  left.every((value, index) => value === right[index]);
