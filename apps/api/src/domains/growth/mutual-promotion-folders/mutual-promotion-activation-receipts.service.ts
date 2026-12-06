import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { MutualPromotionActivationOperation } from '@telegram-system/shared';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { MUTUAL_PROMOTION_CANCELLATION_VERIFICATION } from './mutual-promotion-delivery-evidence';

type ActivationRow = Omit<MutualPromotionActivationOperation, 'acceptedAt'> & {
  acceptedAt: Date;
};

@Injectable()
export class MutualPromotionActivationReceiptsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
  ) {}

  async history(
    actorUserId: string,
  ): Promise<MutualPromotionActivationOperation[]> {
    return this.read(actorUserId);
  }

  async detail(
    actorUserId: string,
    operationId: string,
  ): Promise<MutualPromotionActivationOperation> {
    const [operation] = await this.read(actorUserId, operationId);
    if (!operation)
      throw new NotFoundException('Folder activation receipt not found');
    return operation;
  }

  private async read(actorUserId: string, operationId?: string) {
    const workspaceId =
      await this.workspace.resolveWorkspaceIdForUser(actorUserId);
    // Read from existing delivery evidence, with one bounded aggregate for
    // the requested receipts. Do not duplicate the delivery payload or use
    // the synchronous stream's ephemeral counters as an authority.
    const rows = await this.prisma.$queryRaw<ActivationRow[]>`
      WITH wanted AS MATERIALIZED (
        SELECT "id", "workspaceId", "folderId", "folderTitle", "total", "acceptedAt"
        FROM "MutualPromotionActivationReceipt"
        WHERE "workspaceId" = ${workspaceId} AND "actorUserId" = ${actorUserId}
          ${operationId ? Prisma.sql`AND "id" = ${operationId}::uuid` : Prisma.empty}
        ORDER BY "acceptedAt" DESC, "id" DESC LIMIT 20
      ), disposition AS (
        SELECT wanted."id", CASE
          WHEN delivery."status" = 'DELETED' OR managed."telegramRemoteStatus" = 'AUTO_DELETED' THEN 'deleted'
          WHEN delivery."status" = 'SKIPPED' THEN 'skipped'
          WHEN admission."postId" IS NOT NULL
            OR managed."telegramRemoteStatus" = 'UNKNOWN'
            OR (recovery."postId" IS NOT NULL AND recovery."status" NOT IN ('ACKED', 'REJECTED'))
            OR (recovery."status" = 'ACKED' AND (
                cardinality(recovery."newMessageIds") = 0
                OR NOT (recovery."newMessageIds" <@ (
                  managed."telegramScheduledMessageIds" || managed."telegramMessageIds"
                ))))
            OR managed."deliveryClaimOwner" LIKE 'native-cancel%'
            OR managed."deliveryClaimOwner" LIKE 'reschedule:%'
            THEN 'verificationPending'
          WHEN delivery."status" = 'DELETING' AND delivery."lastError" = ${MUTUAL_PROMOTION_CANCELLATION_VERIFICATION} THEN 'verificationPending'
          WHEN delivery."status" = 'DELETING' THEN 'pending'
          WHEN managed."status" = 'PUBLISHED' AND cardinality(managed."telegramMessageIds") > 0
            THEN 'published'
          WHEN managed."status" = 'SCHEDULED' AND managed."scheduledAt" = logical_post."scheduledAt"
            AND (managed."scheduleMode" = 'LOCAL' OR (
              managed."scheduleMode" = 'TELEGRAM_NATIVE' AND managed."telegramRemoteStatus" = 'SCHEDULED'
              AND cardinality(managed."telegramScheduledMessageIds") > 0))
            THEN 'scheduled'
          WHEN delivery."status" = 'FAILED' OR managed."status" = 'FAILED' THEN 'failed'
          ELSE 'pending' END AS state
        FROM wanted
        JOIN "MutualPromotionFolderPost" logical_post
          ON logical_post."folderId" = wanted."folderId" AND logical_post."workspaceId" = wanted."workspaceId"
        JOIN "MutualPromotionPostDelivery" delivery
          ON delivery."folderPostId" = logical_post."id" AND delivery."workspaceId" = wanted."workspaceId"
        LEFT JOIN "TelegramManagedPost" managed
          ON managed."id" = delivery."managedPostId" AND managed."workspaceId" = wanted."workspaceId"
          AND managed."telegramChannelId" = delivery."telegramChannelId"
        LEFT JOIN "TelegramManagedPostScheduleAdmission" admission ON admission."postId" = managed."id"
        LEFT JOIN "TelegramManagedPostNativeRecovery" recovery ON recovery."postId" = managed."id"
      ), counts AS (
        SELECT "id",
          count(*) FILTER (WHERE state = 'scheduled')::integer AS scheduled,
          count(*) FILTER (WHERE state = 'published')::integer AS published,
          count(*) FILTER (WHERE state = 'pending')::integer AS pending,
          count(*) FILTER (WHERE state = 'verificationPending')::integer AS "verificationPending",
          count(*) FILTER (WHERE state = 'failed')::integer AS failed,
          count(*) FILTER (WHERE state = 'deleted')::integer AS deleted,
          count(*) FILTER (WHERE state = 'skipped')::integer AS skipped
        FROM disposition GROUP BY "id"
      )
      SELECT wanted."id", wanted."folderId", wanted."folderTitle", wanted."acceptedAt", wanted."total",
        COALESCE(folder."status"::text, 'DELETED') AS status,
        COALESCE(counts.scheduled, 0) AS scheduled,
        COALESCE(counts.published, 0) AS published,
        COALESCE(counts.pending, 0) AS pending,
        COALESCE(counts."verificationPending", 0) AS "verificationPending",
        COALESCE(counts.failed, 0) AS failed,
        COALESCE(counts.deleted, 0) AS deleted,
        COALESCE(counts.skipped, 0) AS skipped
      FROM wanted
      LEFT JOIN "MutualPromotionFolder" folder
        ON folder."id" = wanted."folderId" AND folder."workspaceId" = wanted."workspaceId"
      LEFT JOIN counts ON counts."id" = wanted."id"
      ORDER BY wanted."acceptedAt" DESC, wanted."id" DESC
    `;
    return rows.map((row) => ({
      ...row,
      acceptedAt: row.acceptedAt.toISOString(),
    }));
  }
}
