import { ConflictException } from '@nestjs/common';
import {
  Prisma,
  type TelegramAdSalePlacement,
  type TelegramPost,
} from '@prisma/client';
import { validNativeObservationIds } from '../telegram-channels/telegram-managed-post-initial-native-reconciliation.service';

type Scope = Pick<TelegramAdSalePlacement, 'workspaceId' | 'telegramChannelId'>;
type RawIdentity = Pick<TelegramPost, 'id' | 'telegramMessageId' | 'postDate'>;

export async function lockRawIdentities(
  tx: Prisma.TransactionClient,
  scope: Scope,
  ids: string[],
  messageIds: string[],
): Promise<RawIdentity[]> {
  if (!ids.length && !messageIds.length) return [];
  const { workspaceId, telegramChannelId } = scope;
  const conditions: Prisma.Sql[] = [];
  if (ids.length) conditions.push(Prisma.sql`id IN (${Prisma.join(ids)})`);
  if (messageIds.length)
    conditions.push(
      Prisma.sql`"telegramMessageId" IN (${Prisma.join(messageIds)})`,
    );
  return tx.$queryRaw<RawIdentity[]>(Prisma.sql`
    SELECT id, "telegramMessageId", "postDate" FROM "TelegramPost"
    WHERE "workspaceId"=${workspaceId} AND "telegramChannelId"=${telegramChannelId}
      AND (${Prisma.join(conditions, ' OR ')})
    ORDER BY id FOR UPDATE NOWAIT
  `);
}

/** Two new attach transactions targeting any known alias share the exact row
 * locks. Raw and managed paths can contend, but never wait behind delivery. */
export async function assertUnownedIdentity(
  tx: Prisma.TransactionClient,
  placement: TelegramAdSalePlacement,
  rawIds: string[],
  messageIds: string[],
  managedId?: string,
) {
  const rawKeys = new Set(rawIds);
  const messages = new Set(messageIds);
  let managedIds: string[] = [];
  // Known album siblings and direct raw aliases are one identity. Expand
  // the exact scoped connected component; never guess past a corrupt or
  // unexpectedly large overlap. All locks are NOWAIT.
  let closed = false;
  for (let round = 0; round < 4; round++) {
    const before = rawKeys.size + messages.size;
    if (rawKeys.size > 64 || messages.size > 64)
      throw new ConflictException(
        'The post has ambiguous publication aliases.',
      );
    const conditions: Prisma.Sql[] = [];
    if (managedId) conditions.push(Prisma.sql`id=${managedId}`);
    if (rawKeys.size)
      conditions.push(
        Prisma.sql`"telegramPostId" IN (${Prisma.join([...rawKeys])})`,
      );
    if (messages.size) {
      const known = Prisma.sql`ARRAY[${Prisma.join([...messages])}]::text[]`;
      conditions.push(Prisma.sql`post."telegramMessageIds" && ${known}`);
      conditions.push(Prisma.sql`EXISTS (
        SELECT 1 FROM "TelegramManagedPostSendOperation" journal
        WHERE journal."postId"=post.id
          AND journal."workspaceId"=${placement.workspaceId}
          AND journal."channelId"=${placement.telegramChannelId}
          AND journal."messageIds" && ${known}
      )`);
    }
    const aliases = await tx.$queryRaw<
      Array<{
        id: string;
        telegramPostId: string | null;
        telegramMessageIds: string[];
        status: string;
        telegramRemoteStatus: string;
        telegramIdVerificationStatus: string;
      }>
    >(Prisma.sql`
      SELECT id, "telegramPostId", "telegramMessageIds", status, "telegramRemoteStatus", "telegramIdVerificationStatus" FROM "TelegramManagedPost" post
      WHERE "workspaceId"=${placement.workspaceId}
        AND "telegramChannelId"=${placement.telegramChannelId}
        AND (${Prisma.join(conditions, ' OR ')})
      ORDER BY id LIMIT 33 FOR UPDATE NOWAIT
    `);
    if (aliases.length > 32)
      throw new ConflictException(
        'The post has ambiguous publication aliases.',
      );
    managedIds = aliases.map(({ id }) => id);
    for (const alias of aliases) {
      if (
        messages.size &&
        (alias.status !== 'PUBLISHED' ||
          alias.telegramRemoteStatus !== 'PUBLISHED' ||
          alias.telegramIdVerificationStatus !== 'VERIFIED' ||
          !validNativeObservationIds(alias.telegramMessageIds))
      )
        throw new ConflictException(
          'A publication alias is active or not verified.',
        );
      if (alias.telegramPostId) rawKeys.add(alias.telegramPostId);
      for (const message of alias.telegramMessageIds) messages.add(message);
    }
    if (messages.size && managedIds.length) {
      // A retained ACK outside the verified projection is inconsistent
      // evidence, not a second independently attachable publication.
      const acknowledged = await tx.telegramManagedPostSendOperation.findMany({
        where: {
          workspaceId: placement.workspaceId,
          channelId: placement.telegramChannelId,
          postId: { in: managedIds },
          status: 'ACKED',
        },
        select: { postId: true, messageIds: true },
        take: 65,
      });
      const identities = new Map(
        aliases.map((alias) => [alias.id, new Set(alias.telegramMessageIds)]),
      );
      if (
        acknowledged.length > 64 ||
        acknowledged.some(
          (row) =>
            !validNativeObservationIds(row.messageIds) ||
            row.messageIds.some((id) => !identities.get(row.postId)?.has(id)),
        )
      )
        throw new ConflictException(
          'The acknowledged publication identities do not match the verified projection.',
        );
    }
    if (rawKeys.size > 64 || messages.size > 64)
      throw new ConflictException(
        'The post has ambiguous publication aliases.',
      );
    const raw = await lockRawIdentities(
      tx,
      placement,
      [...rawKeys],
      [...messages],
    );
    if ([...rawKeys].some((key) => !raw.some((row) => row.id === key)))
      throw new ConflictException(
        'A publication alias is outside the expected channel.',
      );
    for (const row of raw) {
      rawKeys.add(row.id);
      messages.add(row.telegramMessageId);
    }
    if (rawKeys.size + messages.size === before) {
      closed = true;
      break;
    }
  }
  if (!closed)
    throw new ConflictException('The post has ambiguous publication aliases.');
  if (managedIds.length) {
    const otherDelivery = await tx.telegramManagedPost.findFirst({
      where: {
        id: { in: managedIds },
        workspaceId: placement.workspaceId,
        OR: [
          { mutualPromotionDelivery: { isNot: null } },
          { postBatchDelivery: { isNot: null } },
          { status: 'PUBLISHING' },
          { deliveryClaimOwner: { not: null } },
          { deliveryClaimExpiresAt: { not: null } },
          { scheduleAdmission: { isNot: null } },
          { nativeRecovery: { isNot: null } },
          { nativeCancellationEvidence: { isNot: null } },
          { sendOperations: { some: { status: { not: 'ACKED' } } } },
        ],
      },
      select: { id: true },
    });
    if (otherDelivery)
      throw new ConflictException(
        'This post already belongs to another delivery.',
      );
  }
  const existing = await tx.telegramAdSalePlacement.findFirst({
    where: {
      id: { not: placement.id },
      workspaceId: placement.workspaceId,
      OR: [
        { managedPostId: { in: managedIds } },
        { telegramPostId: { in: [...rawKeys] } },
      ],
    },
    select: { id: true },
  });
  if (existing)
    throw new ConflictException(
      'This post is already attached to another placement.',
    );
}
