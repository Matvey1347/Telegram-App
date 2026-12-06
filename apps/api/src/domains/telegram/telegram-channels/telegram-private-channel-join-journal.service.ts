import {
  BadRequestException,
  ConflictException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma, type TelegramUserAccountIntegration } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';
import { REVOKED_TELEGRAM_SESSION_MESSAGE } from '@api/telegram/shared/mtproto/telegram-session-errors';
import { TokenEncryptionService } from '../../../common/security/token-encryption.service';
import { PrismaService } from '../../../prisma/prisma.service';

type PrivateChannelJoinConnection = Pick<
  TelegramUserAccountIntegration,
  | 'id'
  | 'workspaceId'
  | 'telegramUserId'
  | 'apiId'
  | 'apiHashEncrypted'
  | 'apiHashIv'
  | 'apiHashAuthTag'
  | 'sessionEncrypted'
  | 'sessionIv'
  | 'sessionAuthTag'
>;

type PrivateChannelJoinContext = {
  workspaceId: string;
  actorUserId: string;
  account: PrivateChannelJoinConnection;
  verifiedTelegramUserId: string;
};

type PrivateChannelJoinInput = PrivateChannelJoinContext & {
  inviteHash: string;
};

export type PrivateChannelJoinClaim = Readonly<{
  id: string;
  workspaceId: string;
  actorUserId: string;
  accountId: string;
  token: string;
}>;

type PrivateChannelJoinOutcome =
  | { phase: 'UNKNOWN' | 'PENDING_APPROVAL' | 'REJECTED' }
  | { phase: 'CONFIRMED'; telegramChatId: string };

function membershipChatId(value: string) {
  const chatId = normalizeTelegramChannelId(value);
  if (!chatId || !/^[1-9]\d*$/.test(chatId))
    throw new BadRequestException(
      'Telegram membership proof has no channel identity',
    );
  return chatId;
}

@Injectable()
export class TelegramPrivateChannelJoinJournalService {
  private readonly fingerprintKeyMarker: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: TokenEncryptionService,
  ) {
    this.fingerprintKeyMarker = encryption.fingerprint(
      'telegram-private-channel-join-key',
      'v1',
    );
  }

  async findScopedBinding(
    input: Pick<
      PrivateChannelJoinInput,
      'workspaceId' | 'actorUserId' | 'inviteHash'
    >,
  ) {
    const [row] = await this.prisma.$queryRaw<
      {
        fingerprint: string | null;
        telegramUserId: string | null;
        accountId: string | null;
      }[]
    >`
      SELECT marker."fingerprint", journal."telegramUserId", journal."accountId"
      FROM (VALUES (1)) AS singleton("id")
      LEFT JOIN "TelegramPrivateChannelJoinKey" marker ON marker."id" = singleton."id"
      LEFT JOIN "TelegramPrivateChannelJoinJournal" journal
        ON journal."workspaceId" = ${input.workspaceId}
        AND journal."actorUserId" = ${input.actorUserId}
        AND journal."inviteDigest" = ${this.inviteDigest(input.inviteHash)}
    `;
    if (row?.fingerprint == null) return null;
    this.assertMatchingFingerprintKey(row.fingerprint);
    return row.telegramUserId && row.accountId
      ? { telegramUserId: row.telegramUserId, accountId: row.accountId }
      : null;
  }

  async markPreDispatchRevoked(
    input: PrivateChannelJoinContext,
  ): Promise<boolean> {
    const { membership, connection } = this.currentConnection(input);
    const count = await this.prisma.$executeRaw`
      ${membership}
      UPDATE "TelegramUserAccountIntegration" account
      SET "status" = 'error',
          "lastCheckedAt" = (clock_timestamp() AT TIME ZONE 'UTC'),
          "updatedAt" = (clock_timestamp() AT TIME ZONE 'UTC'),
          "lastErrorMessage" = ${REVOKED_TELEGRAM_SESSION_MESSAGE}
      FROM membership
      WHERE ${connection}
    `;
    return count === 1;
  }

  async claimStart(
    input: PrivateChannelJoinInput,
    assertOwner?: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<PrivateChannelJoinClaim | null> {
    const inviteDigest = this.inviteDigest(input.inviteHash);
    const token = randomUUID();
    const { workspaceId, actorUserId, verifiedTelegramUserId, account } = input;

    return this.prisma.$transaction(async (tx) => {
      if (assertOwner) await assertOwner(tx);
      await this.assertCurrentConnection(tx, input);
      await this.checkFingerprintKey(tx, true);
      // Both the remote identity and local actor are bound to the first
      // attempt, even if an account is aliased or preferred account changes.
      const [row] = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO "TelegramPrivateChannelJoinJournal" (
          "id", "workspaceId", "actorUserId", "accountId", "telegramUserId",
          "inviteDigest", "phase", "claimToken", "createdAt", "updatedAt"
        ) VALUES (
          ${randomUUID()}, ${workspaceId}, ${actorUserId}, ${account.id},
          ${verifiedTelegramUserId}, ${inviteDigest}, 'STARTED', ${token},
          (clock_timestamp() AT TIME ZONE 'UTC'), (clock_timestamp() AT TIME ZONE 'UTC')
        )
        ON CONFLICT DO NOTHING
        RETURNING "id"
      `;
      if (row) {
        await assertOwner?.(tx);
        return {
          id: row.id,
          workspaceId,
          actorUserId,
          accountId: account.id,
          token,
        };
      }
      const [replay] = await tx.$queryRaw<{ id: string }[]>`
        UPDATE "TelegramPrivateChannelJoinJournal"
        SET "phase" = 'STARTED', "claimToken" = ${token},
            "updatedAt" = (clock_timestamp() AT TIME ZONE 'UTC')
        WHERE "phase" = 'REJECTED' AND "workspaceId" = ${workspaceId}
          AND "actorUserId" = ${actorUserId} AND "accountId" = ${account.id}
          AND "telegramUserId" = ${verifiedTelegramUserId} AND "inviteDigest" = ${inviteDigest}
        RETURNING "id"
      `;
      if (!replay) return null;
      await assertOwner?.(tx);
      return {
        id: replay.id,
        workspaceId,
        actorUserId,
        accountId: account.id,
        token,
      };
    });
  }

  async settleStarted(
    claim: PrivateChannelJoinClaim,
    outcome: PrivateChannelJoinOutcome,
  ): Promise<boolean> {
    const chatId =
      outcome.phase === 'CONFIRMED'
        ? membershipChatId(outcome.telegramChatId)
        : null;
    const count = await this.prisma.$executeRaw`
      UPDATE "TelegramPrivateChannelJoinJournal"
      SET "phase" = ${outcome.phase}::"TelegramPrivateChannelJoinPhase",
          "claimToken" = NULL, "telegramChatId" = ${chatId},
          "updatedAt" = (clock_timestamp() AT TIME ZONE 'UTC')
      WHERE "id" = ${claim.id} AND "workspaceId" = ${claim.workspaceId}
        AND "actorUserId" = ${claim.actorUserId} AND "accountId" = ${claim.accountId}
        AND "phase" = 'STARTED' AND "claimToken" = ${claim.token}
    `;
    return count === 1;
  }

  /** The caller must have an exact ChatInviteAlready result from this identity. */
  async confirmMembership(
    input: PrivateChannelJoinInput & { telegramChatId: string },
  ): Promise<boolean> {
    const inviteDigest = this.inviteDigest(input.inviteHash);
    const chatId = membershipChatId(input.telegramChatId);
    return this.prisma.$transaction(async (tx) => {
      await this.assertCurrentConnection(tx, input);
      if (!(await this.checkFingerprintKey(tx, false))) return false;
      const count = await tx.$executeRaw`
        UPDATE "TelegramPrivateChannelJoinJournal"
        SET "phase" = 'CONFIRMED', "claimToken" = NULL, "telegramChatId" = ${chatId},
            "updatedAt" = (clock_timestamp() AT TIME ZONE 'UTC')
        WHERE "telegramUserId" = ${input.verifiedTelegramUserId}
          AND "inviteDigest" = ${inviteDigest} AND "workspaceId" = ${input.workspaceId}
          AND "actorUserId" = ${input.actorUserId}
          AND "phase" IN ('STARTED', 'UNKNOWN', 'PENDING_APPROVAL')
      `;
      return count === 1;
    });
  }

  private inviteDigest(inviteHash: string) {
    if (!/^[A-Za-z0-9_-]+$/.test(inviteHash))
      throw new BadRequestException('Telegram invite is invalid');
    return this.encryption.fingerprint(
      'telegram-private-channel-join',
      inviteHash,
    );
  }

  private assertMatchingFingerprintKey(value: string) {
    if (value !== this.fingerprintKeyMarker) {
      throw new ServiceUnavailableException(
        'Telegram private invite import is temporarily unavailable',
      );
    }
  }

  private async checkFingerprintKey(
    tx: Prisma.TransactionClient,
    initialize: boolean,
  ): Promise<boolean> {
    const readMarker = () =>
      tx.telegramPrivateChannelJoinKey.findUnique({
        where: { id: 1 },
        select: { fingerprint: true },
      });
    const existing = await readMarker();
    if (existing) {
      this.assertMatchingFingerprintKey(existing.fingerprint);
      return true;
    }
    if (!initialize) return false;

    await tx.$executeRaw`
      INSERT INTO "TelegramPrivateChannelJoinKey" ("id", "fingerprint")
      VALUES (1, ${this.fingerprintKeyMarker})
      ON CONFLICT ("id") DO NOTHING
    `;
    // Another process may have initialized the marker with a different key.
    this.assertMatchingFingerprintKey((await readMarker())?.fingerprint ?? '');
    return true;
  }

  private assertVerifiedIdentity(input: PrivateChannelJoinContext) {
    if (
      input.account.workspaceId !== input.workspaceId ||
      input.account.telegramUserId !== input.verifiedTelegramUserId ||
      !/^[1-9]\d*$/.test(input.verifiedTelegramUserId)
    ) {
      throw new ConflictException(
        'Telegram account or workspace access changed',
      );
    }
  }

  async assertCurrentConnection(
    tx: Prisma.TransactionClient,
    input: PrivateChannelJoinContext,
  ) {
    const { membership, connection } = this.currentConnection(input);
    const [active] = await tx.$queryRaw<{ id: string }[]>`
      ${membership}
      SELECT account."id"
      FROM "TelegramUserAccountIntegration" account
      CROSS JOIN membership
      WHERE ${connection}
      FOR SHARE OF account
    `;
    if (!active)
      throw new ConflictException(
        'Telegram account or workspace access changed',
      );
  }

  private currentConnection(input: PrivateChannelJoinContext) {
    this.assertVerifiedIdentity(input);
    const { workspaceId, actorUserId, account, verifiedTelegramUserId } = input;
    const membership = Prisma.sql`
      WITH membership AS MATERIALIZED (
        SELECT 1 FROM "WorkspaceMember"
        WHERE "workspaceId" = ${workspaceId} AND "userId" = ${actorUserId}
        FOR KEY SHARE
      )
    `;
    const connection = Prisma.sql`
      account."id" = ${account.id} AND account."workspaceId" = ${workspaceId}
        AND account."telegramUserId" = ${verifiedTelegramUserId}
        AND account."isActive" AND account."status" = 'connected'
        AND account."apiId" = ${account.apiId}
        AND account."apiHashEncrypted" = ${account.apiHashEncrypted}
        AND account."apiHashIv" = ${account.apiHashIv}
        AND account."apiHashAuthTag" = ${account.apiHashAuthTag}
        AND account."sessionEncrypted" = ${account.sessionEncrypted}
        AND account."sessionIv" = ${account.sessionIv}
        AND account."sessionAuthTag" = ${account.sessionAuthTag}
    `;
    return { membership, connection };
  }
}
