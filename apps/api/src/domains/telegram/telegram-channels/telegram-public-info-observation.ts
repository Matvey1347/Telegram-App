import type {
  Prisma,
  TelegramChannel,
  TelegramUserAccountIntegration,
} from '@prisma/client';

export type PublicInfoAccount = Pick<
  TelegramUserAccountIntegration,
  | 'id'
  | 'workspaceId'
  | 'updatedAt'
  | 'telegramUserId'
  | 'apiId'
  | 'apiHashEncrypted'
  | 'apiHashIv'
  | 'apiHashAuthTag'
  | 'sessionEncrypted'
  | 'sessionIv'
  | 'sessionAuthTag'
  | 'label'
  | 'username'
  | 'firstName'
  | 'phoneMasked'
>;

export type PublicInfoSyncExecution = {
  actorUserId?: string;
  allowedAccountIds: ReadonlySet<string>;
  beforeRemote(sourceId: string): Promise<void>;
  assertLive(tx: Prisma.TransactionClient, sourceIds: string[]): Promise<void>;
  onCommitted(
    tx: Prisma.TransactionClient,
    result: {
      pendingJoinRequestsVerified: boolean;
      subscribersCount: number | null;
    },
  ): Promise<void>;
};

export const publicInfoObservationSelect = {
  id: true,
  workspaceId: true,
  telegramChatId: true,
  username: true,
  telegramAccessHash: true,
  inviteLink: true,
  photoUrl: true,
  title: true,
  description: true,
  currentSubscribersCount: true,
  pendingJoinRequestsCount: true,
  accessMode: true,
  requiresJoinRequest: true,
  updatedAt: true,
} as const satisfies Prisma.TelegramChannelSelect;

export type PublicInfoObservationIdentity = Pick<
  TelegramChannel,
  keyof typeof publicInfoObservationSelect
>;

export function readPublicInfoObservationIdentity(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  channelId: string,
) {
  return tx.telegramChannel.findFirst({
    where: { id: channelId, workspaceId, isActive: true, archivedAt: null },
    select: publicInfoObservationSelect,
  });
}

export type ChannelPendingObservation = {
  updatedAt: Date;
  telegramChatId: string | null;
  pendingJoinRequestsCount: number;
};

export class PublicInfoAccountRateLimit extends Error {
  constructor(
    readonly accountId: string,
    readonly telegramUserId: string,
    readonly retryAfterMs: number,
  ) {
    super('Telegram account rate limited');
  }
}

export async function publicInfoObservationClock(tx: Prisma.TransactionClient) {
  const [row] = await tx.$queryRaw<{ observedAt: Date }[]>`
    SELECT date_trunc('milliseconds', clock_timestamp() AT TIME ZONE 'UTC') AS "observedAt"
  `;
  return row.observedAt;
}

export async function lockFreshPublicInfoObservation(
  tx: Prisma.TransactionClient,
  identity: PublicInfoObservationIdentity,
  observedAt: Date,
  accounts: PublicInfoAccount[],
) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "TelegramChannel"
    WHERE "id" = ${identity.id} AND "workspaceId" = ${identity.workspaceId}
      AND "isActive" AND "archivedAt" IS NULL
      AND "telegramChatId" IS NOT DISTINCT FROM ${identity.telegramChatId}
      AND "username" IS NOT DISTINCT FROM ${identity.username}
      AND "telegramAccessHash" IS NOT DISTINCT FROM ${identity.telegramAccessHash}
      AND "inviteLink" IS NOT DISTINCT FROM ${identity.inviteLink}
      AND "updatedAt" = ${identity.updatedAt}
      AND "photoUrl" IS NOT DISTINCT FROM ${identity.photoUrl}
      AND "title" = ${identity.title}
      AND "description" IS NOT DISTINCT FROM ${identity.description}
      AND "currentSubscribersCount" IS NOT DISTINCT FROM ${identity.currentSubscribersCount}
      AND "pendingJoinRequestsCount" = ${identity.pendingJoinRequestsCount}
      AND "accessMode"::text = ${identity.accessMode}
      AND "requiresJoinRequest" = ${identity.requiresJoinRequest}
      AND ("lastPublicSyncedAt" IS NULL OR "lastPublicSyncedAt" < ${observedAt})
      AND ("lastEntityResolvedAt" IS NULL OR "lastEntityResolvedAt" < ${observedAt})
    FOR NO KEY UPDATE
  `;
  if (!rows.length) return false;
  // Revalidate the credential version used by each contributing observation.
  // Lock order is stable when an alternate account supplied a photo or count.
  for (const account of [...accounts].sort((a, b) =>
    a.id.localeCompare(b.id),
  )) {
    const sources = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "TelegramUserAccountIntegration"
      WHERE "id" = ${account.id} AND "workspaceId" = ${identity.workspaceId}
        AND "isActive" AND "status" = 'connected' AND "updatedAt" = ${account.updatedAt}
        AND "telegramUserId" IS NOT DISTINCT FROM ${account.telegramUserId}
      FOR SHARE
    `;
    if (!sources.length) return false;
  }
  return true;
}
