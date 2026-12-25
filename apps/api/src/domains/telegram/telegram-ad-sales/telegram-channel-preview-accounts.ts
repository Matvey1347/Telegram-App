import {
  Prisma,
  TelegramUserAccountStatus,
  type PrismaClient,
} from '@prisma/client';

/** One pass of an account ends well inside this; the next person waits for it. */
export const PREVIEW_INTERVAL_MS = 30_000;
const LIMIT_PAUSE_MS = 60 * 60_000;
const FAILURE_PAUSE_MS = 5 * 60_000;
const TASK_KEY = 'telegram.client_channel_preview';

type Db = Pick<
  PrismaClient,
  'telegramUserAccountIntegration' | 'scheduledTaskLease'
>;

const lockKeyOf = (telegramUserId: string) => `${TASK_KEY}:${telegramUserId}`;

/**
 * The accounts a channel may be looked up through. One that publishes, here or
 * in any other workspace, is never among them: a read would share, hold or
 * close the connection a post leaves by.
 */
export async function findPreviewAccounts(db: Db, workspaceId: string) {
  const connected = await db.telegramUserAccountIntegration.findMany({
    where: {
      workspaceId,
      isActive: true,
      status: TelegramUserAccountStatus.connected,
      sessionEncrypted: { not: null },
    },
    orderBy: [{ isPreferredInviteLinkAccount: 'desc' }, { id: 'asc' }],
    select: {
      telegramUserId: true,
      apiId: true,
      apiHashEncrypted: true,
      apiHashIv: true,
      apiHashAuthTag: true,
      sessionEncrypted: true,
      sessionIv: true,
      sessionAuthTag: true,
    },
  });
  const publishers = new Set(
    (
      await db.telegramUserAccountIntegration.findMany({
        where: {
          telegramUserId: {
            in: connected.flatMap((account) => account.telegramUserId ?? []),
          },
          isActive: true,
          mtprotoPublishingEnabled: true,
        },
        select: { telegramUserId: true },
      })
    ).map((account) => account.telegramUserId),
  );
  const free = connected.flatMap(({ telegramUserId, ...account }) =>
    // Without the Telegram id nobody can tell whether it publishes elsewhere.
    telegramUserId && !publishers.has(telegramUserId)
      ? [{ ...account, telegramUserId }]
      : [],
  );
  return { connected: connected.length, free };
}

/** One pass per account at a time, whoever asks and from whichever workspace. */
export async function claimPreview(
  db: Db,
  telegramUserId: string,
  now = new Date(),
) {
  const lockKey = lockKeyOf(telegramUserId);
  const state = {
    ownerId: telegramUserId,
    expiresAt: new Date(now.getTime() + PREVIEW_INTERVAL_MS),
  };
  const { count } = await db.scheduledTaskLease.updateMany({
    where: { lockKey, expiresAt: { lte: now } },
    data: state,
  });
  if (count) return true;
  try {
    await db.scheduledTaskLease.create({
      data: { lockKey, taskKey: TASK_KEY, ...state },
    });
    return true;
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    )
      return false;
    throw error;
  }
}

/** After a limit or a failure the account rests, for every workspace. */
export async function pausePreview(
  db: Db,
  telegramUserId: string,
  waitSeconds: number | null,
  now = new Date(),
) {
  const pause =
    waitSeconds === null
      ? FAILURE_PAUSE_MS
      : Math.max(LIMIT_PAUSE_MS, waitSeconds * 1000);
  await db.scheduledTaskLease.updateMany({
    where: { lockKey: lockKeyOf(telegramUserId) },
    data: { expiresAt: new Date(now.getTime() + pause) },
  });
}
