import { ConflictException } from '@nestjs/common';
import type { Prisma, TelegramUserAccountIntegration } from '@prisma/client';

export const nativeObservationUnavailable = () =>
  new ConflictException(
    'The original native schedule could not be verified. Existing evidence remains blocked; no new send is permitted.',
  );

export type NativeObservationScope = {
  postId: string;
  workspaceId: string;
  channelId: string;
};

/** Short locks after network I/O: preserve exact account and destination,
 * serialize operator projections within the channel, and read DB time. */
export async function lockNativeObservationScope(
  tx: Prisma.TransactionClient,
  scope: NativeObservationScope & {
    telegramChatId: string;
    telegramUserId: string;
    sourceId: string;
    accountUpdatedAt: Date;
    scheduledAt: Date;
    timing?: 'before' | 'after' | 'identity-only';
  },
) {
  const [locked] = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "TelegramManagedPost"
    WHERE "id" = ${scope.postId} AND "workspaceId" = ${scope.workspaceId}
      AND "telegramChannelId" = ${scope.channelId}
    FOR NO KEY UPDATE NOWAIT
  `;
  if (!locked) throw nativeObservationUnavailable();
  const [target] = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "TelegramChannel"
    WHERE "id" = ${scope.channelId} AND "workspaceId" = ${scope.workspaceId}
      AND "telegramChatId" = ${scope.telegramChatId} AND "isActive"
    FOR NO KEY UPDATE NOWAIT
  `;
  const [sender] = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "TelegramUserAccountIntegration"
    WHERE "id" = ${scope.sourceId} AND "workspaceId" = ${scope.workspaceId}
      AND "telegramUserId" = ${scope.telegramUserId}
      AND "status" = 'connected' AND "isActive"
      AND "updatedAt" = (${scope.accountUpdatedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
    FOR SHARE NOWAIT
  `;
  const [clock] = await tx.$queryRaw<{ now: Date }[]>`
    SELECT clock_timestamp() AT TIME ZONE 'UTC' AS now
  `;
  if (
    !target ||
    !sender ||
    (scope.timing !== 'identity-only' &&
      (scope.timing === 'after'
        ? scope.scheduledAt > clock.now
        : scope.scheduledAt <= clock.now))
  )
    throw nativeObservationUnavailable();
  return clock.now;
}

export function validNativeObservationIds(ids: string[]) {
  return (
    Array.isArray(ids) &&
    ids.length > 0 &&
    ids.length <= 100 &&
    new Set(ids).size === ids.length &&
    ids.every((id) => /^[1-9]\d{0,9}$/.test(id) && Number(id) <= 2147483647)
  );
}

const nativeCredentialFields = {
  apiId: true,
  apiHashEncrypted: true,
  apiHashIv: true,
  apiHashAuthTag: true,
  sessionEncrypted: true,
  sessionIv: true,
  sessionAuthTag: true,
} as const satisfies Prisma.TelegramUserAccountIntegrationSelect;
export type NativeScheduleAccount = Pick<
  TelegramUserAccountIntegration,
  'id' | 'telegramUserId'
> &
  Partial<
    Pick<
      TelegramUserAccountIntegration,
      'updatedAt' | keyof typeof nativeCredentialFields
    >
  >;

export async function assertNativeAccountCredentialSnapshot(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  account: NativeScheduleAccount,
) {
  const current = await tx.telegramUserAccountIntegration.findUnique({
    where: { id: account.id, workspaceId },
    select: nativeCredentialFields,
  });
  const fields = Object.keys(
    nativeCredentialFields,
  ) as (keyof typeof nativeCredentialFields)[];
  if (!current || fields.some((key) => current[key] !== account[key]))
    throw nativeObservationUnavailable();
}
