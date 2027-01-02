import { Injectable } from '@nestjs/common';
import {
  Prisma,
  TelegramAdPlacementStatus,
  TelegramAdSaleStatus,
} from '@prisma/client';
import { CRM_AUDIENCE_TAG_NAMES, type CrmTagSummary } from '@telegram-system/shared';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import { PrismaService } from '../../../prisma/prisma.service';
import { AUDIENCE_TAG_WHERE, audienceSide } from './telegram-crm-audience-tag';
import { wakeAudienceRepairAfterCommit } from './telegram-crm-audience-repair-wake';
import { enqueueAudienceBackfill } from './telegram-crm-audience-backfill-enqueue';
import { wakeAudienceBackfill } from './telegram-crm-audience-backfill-wake';
import type {
  TelegramCrmMtprotoDialogFolder,
} from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';

type DbClient = PrismaService | Prisma.TransactionClient;

export function lockCrmTagSettings(
  db: Prisma.TransactionClient,
  workspaceId: string,
) {
  return acquirePostgresTransactionLock(db, `crm-tag-settings:${workspaceId}`);
}

export const CRM_WORKFLOW_TAGS = [
  {
    systemKey: 'WORKFLOW:FOLDER',
    name: '📁 Folder',
    color: '#f59e0b',
    position: 10,
  },
  {
    systemKey: 'WORKFLOW:MUTUAL_PROMOTION',
    name: '🤝 VP',
    color: '#a78bfa',
    position: 20,
  },
  {
    systemKey: 'WORKFLOW:INBOUND_AD_OFFER',
    name: '📁🤝 Folder VP',
    color: '#34d399',
    position: 30,
  },
] as const;

export const CRM_WORKFLOW_TAG_SYSTEM_KEYS = CRM_WORKFLOW_TAGS.map(
  (tag) => tag.systemKey,
);

export const TELEGRAM_FOLDER_TAG_PREFIX = 'TELEGRAM_FOLDER:';

export const CRM_VISIBLE_TAG_WHERE = {
  OR: [
    { systemKey: null },
    { systemKey: { in: CRM_WORKFLOW_TAG_SYSTEM_KEYS } },
  ],
} satisfies Prisma.TelegramAdvertiserTagWhereInput;

const telegramFolderColors: Record<number, string> = {
  0: '#ef4444',
  1: '#f97316',
  2: '#a78bfa',
  3: '#22c55e',
  4: '#06b6d4',
  5: '#3b82f6',
  6: '#ec4899',
};

export function telegramFolderTagDefinition(
  accountId: string,
  folder: TelegramCrmMtprotoDialogFolder,
) {
  return {
    systemKey: `${TELEGRAM_FOLDER_TAG_PREFIX}${accountId}:${folder.id}`,
    name: folder.emoticon ? `${folder.emoticon} ${folder.title}` : folder.title,
    color:
      folder.color == null || folder.color < 0
        ? null
        : (telegramFolderColors[folder.color] ?? null),
    position: 300 + folder.id,
  };
}

export const crmTagSelect = {
  id: true,
  name: true,
  color: true,
  systemKey: true,
  audienceKey: true,
  emoji: true,
} satisfies Prisma.TelegramAdvertiserTagSelect;

export type CrmTagRow = Prisma.TelegramAdvertiserTagGetPayload<{
  select: typeof crmTagSelect;
}>;

export function mapCrmTag({ emoji, audienceKey, ...tag }: CrmTagRow): CrmTagSummary {
  return {
    ...tag,
    ...(audienceKey === 'внут' || audienceKey === 'внеш' ? { audienceKey } : {}),
    ...(emoji ? { emojiPresentation: { type: 'unicode', value: emoji, name: tag.name } } : {}),
    isSystem: Boolean(tag.systemKey || audienceKey) || CRM_AUDIENCE_TAG_NAMES.some((name) => name === tag.name),
    assignmentMode:
      tag.systemKey?.startsWith('NETWORK:') ||
      tag.systemKey?.startsWith('CHANNEL:') ||
      tag.systemKey?.startsWith(TELEGRAM_FOLDER_TAG_PREFIX)
        ? 'AUTOMATIC'
        : 'MANUAL',
  };
}

@Injectable()
export class TelegramCrmSystemTagsService {
  constructor(private readonly prisma: PrismaService) {}

  async ensureWorkflowTags(workspaceId: string, db: DbClient = this.prisma) {
    const keys = CRM_WORKFLOW_TAGS.map((tag) => tag.systemKey);
    const existing = await db.telegramAdvertiserTag.findMany({
      where: { workspaceId, systemKey: { in: keys } },
      select: { systemKey: true },
    });
    const existingKeys = new Set(existing.map((tag) => tag.systemKey));
    const missing = CRM_WORKFLOW_TAGS.filter(
      (tag) => !existingKeys.has(tag.systemKey),
    );
    if (missing.length) {
      await db.telegramAdvertiserTag.createMany({
        data: missing.map((tag) => ({ workspaceId, ...tag })),
        skipDuplicates: true,
      });
    }
  }

  async syncPurchasedTags(
    workspaceId: string,
    advertiserId: string,
    db?: Prisma.TransactionClient,
  ) {
    return db
      ? syncPurchasedCrmTags(db, workspaceId, advertiserId)
      : this.prisma.$transaction((tx) =>
          syncPurchasedCrmTags(tx, workspaceId, advertiserId),
        );
  }

  async ensureLocalContactTags(
    workspaceId: string,
    existing: readonly CrmTagRow[],
  ) {
    const identities = new Set(
      existing.map((tag) => audienceSide(tag) ?? tag.audienceKey ?? tag.name),
    );
    const missing = [
      { name: 'внеш', audienceKey: 'внеш', color: '#38bdf8', position: 40 },
      { name: 'внут', audienceKey: 'внут', color: '#a78bfa', position: 41 },
    ].filter(({ audienceKey }) => !identities.has(audienceKey));
    if (!missing.length) return false;
    const settings =
      await this.prisma.telegramAdCrmWorkspaceSettings.findUnique({
        where: { workspaceId },
        select: { disabledAudienceTagKeys: true },
      });
    if (
      missing.every(({ audienceKey }) =>
        settings?.disabledAudienceTagKeys.includes(audienceKey),
      )
    )
      return false;
    let queued = false;
    const changed = await this.prisma.$transaction(async (tx) => {
      await lockCrmTagSettings(tx, workspaceId);
      const current = await tx.telegramAdCrmWorkspaceSettings.findUnique({
        where: { workspaceId },
        select: { disabledAudienceTagKeys: true },
      });
      const enabled = missing.filter(
        ({ audienceKey }) =>
          !current?.disabledAudienceTagKeys.includes(audienceKey),
      );
      if (!enabled.length) return false;
      const result = await tx.telegramAdvertiserTag.createMany({
        data: enabled.map((tag) => ({ ...tag, workspaceId })),
        skipDuplicates: true,
      });
      if (result.count) queued = await enqueueAudienceBackfill(tx, workspaceId);
      return result.count > 0;
    });
    if (queued) wakeAudienceBackfill();
    return changed;
  }
}

export async function syncPurchasedCrmTags(
  db: Prisma.TransactionClient,
  workspaceId: string,
  advertiserId: string,
  deferAudience = false,
) {
  const placements = await db.telegramAdSalePlacement.findMany({
    where: {
      workspaceId,
      status: {
        notIn: [
          TelegramAdPlacementStatus.CANCELLED,
          TelegramAdPlacementStatus.MISSED,
        ],
      },
      sale: {
        advertiserId,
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
    select: {
      telegramChannel: {
        select: {
          id: true,
          title: true,
          networkMembers: {
            select: { network: { select: { id: true, name: true } } },
          },
        },
      },
      network: { select: { id: true, name: true } },
    },
  });
  const purchaseSetting = db.telegramAdCrmWorkspaceSettings
    ? await db.telegramAdCrmWorkspaceSettings.findUnique({
        where: { workspaceId },
        select: { purchaseTagId: true },
      })
    : null;

  const definitions = new Map<
    string,
    { name: string; color: string; position: number }
  >();
  for (const placement of placements) {
    const channel = placement.telegramChannel;
    definitions.set(`CHANNEL:${channel.id}`, {
      name: `Channel · ${channel.title}`,
      color: '#38bdf8',
      position: 200,
    });
    const networks = placement.network
      ? [placement.network]
      : channel.networkMembers.map((member) => member.network);
    for (const network of networks) {
      definitions.set(`NETWORK:${network.id}`, {
        name: `Network · ${network.name}`,
        color: '#60a5fa',
        position: 100,
      });
    }
  }
  const systemKeys = [...definitions.keys()];
  if (systemKeys.length) {
    const existing = await db.telegramAdvertiserTag.findMany({
      where: { workspaceId, systemKey: { in: systemKeys } },
      select: { systemKey: true },
    });
    const existingKeys = new Set(existing.map((tag) => tag.systemKey));
    const missing = systemKeys.filter((key) => !existingKeys.has(key));
    if (missing.length) {
      await db.telegramAdvertiserTag.createMany({
        data: missing.map((systemKey) => ({
          workspaceId,
          systemKey,
          ...definitions.get(systemKey)!,
        })),
        skipDuplicates: true,
      });
    }
  }

  const [tags, automaticAssignments] = await Promise.all([
    db.telegramAdvertiserTag.findMany({
      where: { workspaceId, systemKey: { in: systemKeys } },
      select: { id: true, systemKey: true },
    }),
    db.telegramAdvertiserTagAssignment.findMany({
      where: {
        workspaceId,
        advertiserId,
        tag: {
          OR: [
            { systemKey: { startsWith: 'NETWORK:' } },
            { systemKey: { startsWith: 'CHANNEL:' } },
          ],
        },
      },
      select: { tagId: true, tag: { select: { systemKey: true } } },
    }),
  ]);
  const desiredKeys = new Set(systemKeys);
  const staleTagIds = automaticAssignments
    .filter(
      (assignment) =>
        !assignment.tag.systemKey || !desiredKeys.has(assignment.tag.systemKey),
    )
    .map((assignment) => assignment.tagId);
  if (staleTagIds.length) {
    await db.telegramAdvertiserTagAssignment.deleteMany({
      where: { workspaceId, advertiserId, tagId: { in: staleTagIds } },
    });
  }
  const assignedTagIds = new Set(
    automaticAssignments.map((assignment) => assignment.tagId),
  );
  const missingAssignments = tags.filter((tag) => !assignedTagIds.has(tag.id));
  let configuredTag = purchaseSetting?.purchaseTagId
    ? await db.telegramAdvertiserTag.findFirst({
        where: { id: purchaseSetting.purchaseTagId, workspaceId },
        select: { id: true, name: true, audienceKey: true, systemKey: true },
      })
    : null;
  if (deferAudience) wakeAudienceRepairAfterCommit();
  if (audienceSide(configuredTag) && deferAudience) {
    await db.telegramCrmAudiencePurchaseEvent.create({
      data: {
        workspaceId,
        advertiserId,
        tagId: configuredTag!.id,
        availableAt: new Date(),
      },
    });
    configuredTag = null;
  } else if (audienceSide(configuredTag)) {
    // Sales may already hold a contact row lock: never wait for tag edits here.
    const [lock] = await db.$queryRaw<Array<{ locked: boolean }>>`
      SELECT pg_try_advisory_xact_lock(hashtextextended(${`crm-tag-settings:${workspaceId}`}, 0)) AS locked
    `;
    if (!lock?.locked) {
      await db.telegramCrmAudiencePurchaseRetry.upsert({
        where: { workspaceId_advertiserId: { workspaceId, advertiserId } },
        create: { workspaceId, advertiserId },
        update: { revision: { increment: 1 } },
      });
      await db.telegramCrmAudienceRepairJob.upsert({
        where: { workspaceId },
        create: { workspaceId, revision: 1 },
        update: { revision: { increment: 1 } },
      });
      await db.telegramCrmAudienceRepairJob.updateMany({
        where: { workspaceId, claimToken: null },
        data: { leaseUntil: null },
      });
      wakeAudienceRepairAfterCommit();
    }
    const existing = lock?.locked
      ? await db.telegramAdvertiserTagAssignment.findFirst({
          where: { workspaceId, advertiserId, tag: AUDIENCE_TAG_WHERE },
          select: { tagId: true },
        })
      : true;
    const contact = lock?.locked && !existing
      ? await db.telegramAdvertiser.findFirst({ where: { id: advertiserId, workspaceId }, select: { audienceSuppressed: true } })
      : null;
    if (existing || contact?.audienceSuppressed) configuredTag = null;
  }
  const assignments = [
    ...missingAssignments.map((tag) => ({
      workspaceId,
      advertiserId,
      tagId: tag.id,
    })),
    ...(configuredTag
      ? [{ workspaceId, advertiserId, tagId: configuredTag.id }]
      : []),
  ];
  if (!assignments.length) return;
  await db.telegramAdvertiserTagAssignment.createMany({
    data: assignments,
    skipDuplicates: true,
  });
}
