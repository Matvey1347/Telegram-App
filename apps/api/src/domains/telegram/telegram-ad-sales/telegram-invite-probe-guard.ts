import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';

/** A reservation has no expiry: it is cleared only after transport shutdown is confirmed. */
@Injectable()
export class TelegramInviteProbeGuard {
  constructor(private readonly prisma: PrismaService) {}

  async reserve(workspaceId: string) {
    const token = randomUUID();
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      UPDATE "TelegramUserAccountIntegration" AS account
      SET "inviteProbeToken" = ${token}, "updatedAt" = NOW()
      WHERE account."id" = (
        SELECT candidate."id" FROM "TelegramUserAccountIntegration" candidate
        WHERE candidate."workspaceId" = ${workspaceId}
          AND candidate."isActive" = true AND candidate."status" = 'connected'
          AND candidate."mtprotoPublishingEnabled" = false AND candidate."isPriorityPublisher" = false
          AND candidate."crmSyncEnabled" = false AND candidate."crmSendEnabled" = false
          AND candidate."inviteProbeToken" IS NULL
          AND candidate."sessionEncrypted" IS NOT NULL AND candidate."sessionIv" IS NOT NULL AND candidate."sessionAuthTag" IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM "TelegramChannelSourceAccess" s WHERE s."workspaceId" = candidate."workspaceId" AND s."sourceId" = candidate."id" AND s."sourceType" = 'MTPROTO' AND (s."canPostMessages" OR s."canEditMessages" OR s."canDeleteMessages"))
          AND NOT EXISTS (SELECT 1 FROM "TelegramManagedPost" p WHERE p."workspaceId" = candidate."workspaceId" AND p."sourceId" = candidate."id")
          AND NOT EXISTS (SELECT 1 FROM "TelegramManagedPostRevision" p WHERE p."workspaceId" = candidate."workspaceId" AND p."sourceId" = candidate."id")
          AND NOT EXISTS (SELECT 1 FROM "TelegramManagedPostScheduleAdmission" p WHERE p."workspaceId" = candidate."workspaceId" AND p."sourceId" = candidate."id")
          AND NOT EXISTS (SELECT 1 FROM "TelegramManagedPostNativeRecovery" p WHERE p."workspaceId" = candidate."workspaceId" AND p."sourceId" = candidate."id")
          AND NOT EXISTS (SELECT 1 FROM "TelegramManagedPostSendOperation" p WHERE p."workspaceId" = candidate."workspaceId" AND p."sourceId" = candidate."id")
        ORDER BY candidate."id" FOR UPDATE SKIP LOCKED LIMIT 1
      ) AND account."inviteProbeToken" IS NULL AND account."mtprotoPublishingEnabled" = false
      RETURNING account."id"`;
    return rows[0] ? { id: rows[0].id, token } : null;
  }

  async release(workspaceId: string, accountId: string, token: string) {
    await this.prisma.telegramUserAccountIntegration.updateMany({
      where: { workspaceId, id: accountId, inviteProbeToken: token },
      data: { inviteProbeToken: null },
    });
  }
}
