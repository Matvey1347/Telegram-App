import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  Prisma,
  type TelegramUserAccountIntegration,
  TelegramUserAccountStatus,
} from '@prisma/client';
import type { TelegramImportInput } from '@api/telegram/shared/imports/telegram-import.helpers';
import {
  getTelegramFloodWaitSeconds,
  isRevokedTelegramSessionError,
  REVOKED_TELEGRAM_SESSION_MESSAGE,
} from '@api/telegram/shared/mtproto/telegram-session-errors';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { TelegramChannelImportPreparationService } from './telegram-channel-import-preparation.service';
import { readTelegramImportClock } from './telegram-import-operation-time';

const MAX_ACCOUNTS_PER_ATTEMPT = 3;
type AssertLive = (tx?: Prisma.TransactionClient) => Promise<void>;
type ConnectedAccounts = Awaited<
  ReturnType<TelegramChannelImportPreparationService['connectedAccounts']>
>;

type PublicImportAccount = Pick<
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

function publicImportConnectionIdentity(
  account: PublicImportAccount,
): PublicImportAccount {
  const {
    id,
    workspaceId,
    telegramUserId,
    apiId,
    apiHashEncrypted,
    apiHashIv,
    apiHashAuthTag,
    sessionEncrypted,
    sessionIv,
    sessionAuthTag,
  } = account;
  return {
    id,
    workspaceId,
    telegramUserId,
    apiId,
    apiHashEncrypted,
    apiHashIv,
    apiHashAuthTag,
    sessionEncrypted,
    sessionIv,
    sessionAuthTag,
  };
}

export class PublicChannelImportCooldown extends Error {
  constructor(
    readonly retryAt: Date,
    readonly attempted: boolean,
  ) {
    super('Telegram public channel lookup is temporarily rate limited');
  }
}

function accountChanged() {
  return new ServiceUnavailableException(
    'The Telegram account changed during channel lookup',
  );
}

async function readPublicImportConnection(
  db: Prisma.TransactionClient,
  account: PublicImportAccount,
  lock?: 'share' | 'update',
) {
  const locking =
    lock === 'share'
      ? Prisma.sql`FOR SHARE`
      : lock === 'update'
        ? Prisma.sql`FOR UPDATE`
        : Prisma.empty;
  const [current] = await db.$queryRaw<
    (PublicImportAccount & {
      publicChannelImportRetryAfter: Date | null;
      now: Date;
    })[]
  >`
    SELECT "id", "workspaceId", "telegramUserId", "apiId",
           "apiHashEncrypted", "apiHashIv", "apiHashAuthTag",
           "sessionEncrypted", "sessionIv", "sessionAuthTag",
           "publicChannelImportRetryAfter", clock_timestamp() AT TIME ZONE 'UTC' AS now
    FROM "TelegramUserAccountIntegration"
    WHERE "id" = ${account.id} AND "workspaceId" = ${account.workspaceId}
      AND "isActive" AND "status" = ${TelegramUserAccountStatus.connected}::"TelegramUserAccountStatus"
    ${locking}
  `;
  const expected = publicImportConnectionIdentity(account);
  if (
    !current ||
    (Object.keys(expected) as Array<keyof PublicImportAccount>).some(
      (field) => current[field] !== expected[field],
    )
  )
    throw accountChanged();
  return current;
}

export async function assertPublicImportConnection(
  tx: Prisma.TransactionClient,
  account: PublicImportAccount,
) {
  await readPublicImportConnection(tx, account, 'share');
}

async function recordFloodWait(
  db: PrismaService,
  account: PublicImportAccount,
  seconds: number,
  assertLive: AssertLive,
) {
  return db.$transaction(async (tx) => {
    const current = await readPublicImportConnection(tx, account, 'update');
    // Account before operation, matching the successful channel transaction.
    await assertLive(tx);
    const now = await readTelegramImportClock(tx);
    const deadline = new Date(now.getTime() + seconds * 1_000);
    if (
      current.publicChannelImportRetryAfter &&
      current.publicChannelImportRetryAfter >= deadline
    )
      return current.publicChannelImportRetryAfter;
    await tx.telegramUserAccountIntegration.update({
      where: { id: account.id },
      data: { publicChannelImportRetryAfter: deadline },
    });
    return deadline;
  });
}

async function markInvalidSession(
  db: PrismaService,
  account: PublicImportAccount,
  assertLive: AssertLive,
) {
  await db.$transaction(async (tx) => {
    const { count } = await tx.telegramUserAccountIntegration.updateMany({
      where: {
        ...publicImportConnectionIdentity(account),
        isActive: true,
        status: TelegramUserAccountStatus.connected,
      },
      data: {
        status: TelegramUserAccountStatus.error,
        lastCheckedAt: new Date(),
        lastErrorMessage: REVOKED_TELEGRAM_SESSION_MESSAGE,
      },
    });
    if (count !== 1) throw accountChanged();
    // Roll back if this attempt lost its lease or actor.
    await assertLive(tx);
  });
}

export async function resolvePublicImportEntity(
  db: PrismaService,
  preparation: TelegramChannelImportPreparationService,
  accounts: ConnectedAccounts,
  input: TelegramImportInput,
  assertLive: AssertLive,
) {
  const now = await readTelegramImportClock(db);
  let earliestRetryAt: Date | undefined;
  let attempts = 0;
  const rememberWait = (deadline: Date) => {
    if (!earliestRetryAt || deadline < earliestRetryAt)
      earliestRetryAt = deadline;
  };
  for (const account of accounts) {
    const knownDeadline = account.publicChannelImportRetryAfter;
    if (knownDeadline && knownDeadline > now) {
      rememberWait(knownDeadline);
      continue;
    }
    if (attempts === MAX_ACCOUNTS_PER_ATTEMPT)
      throw new ServiceUnavailableException(
        'Channel lookup needs another connected Telegram account',
      );
    const current = await readPublicImportConnection(db, account);
    if (
      current.publicChannelImportRetryAfter &&
      current.publicChannelImportRetryAfter > current.now
    ) {
      rememberWait(current.publicChannelImportRetryAfter);
      continue;
    }
    await assertLive();
    attempts += 1;
    try {
      const entity = await preparation.resolveImportEntity(
        account,
        input,
        true,
      );
      return {
        account,
        info: preparation.ensureImportableChannelEntity(entity, input.type),
      };
    } catch (error) {
      const wait = getTelegramFloodWaitSeconds(error);
      if (wait !== null) {
        const deadline = await recordFloodWait(db, account, wait, assertLive);
        throw new PublicChannelImportCooldown(deadline, true);
      }
      if (!isRevokedTelegramSessionError(error)) throw error;
      await markInvalidSession(db, account, assertLive);
    }
  }
  if (earliestRetryAt)
    throw new PublicChannelImportCooldown(earliestRetryAt, attempts > 0);
  throw new BadRequestException(REVOKED_TELEGRAM_SESSION_MESSAGE);
}
