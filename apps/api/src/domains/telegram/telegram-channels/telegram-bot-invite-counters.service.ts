import { Injectable } from '@nestjs/common';
import {
  Prisma,
  type TelegramBotInviteEvent,
  type TelegramInviteLink,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { normalizeTelegramInviteLink } from '@telegram-system/shared/telegram-invite-link';

const RETENTION_MS = 7 * 86_400_000;
type InviteEvent = {
  botId: string;
  updateId: string;
  chatId: string;
  url: string;
  telegramUserId: string;
  kind: 'REQUEST' | 'JOIN';
  occurredAt: Date;
};
type Snapshot = { value: number; startedAt: Date; finishedAt: Date };
type UpsertSnapshot = {
  workspaceId: string;
  channelId: string;
  chatId: string;
  url: string;
  create: Prisma.TelegramInviteLinkUncheckedCreateInput;
  update: Prisma.TelegramInviteLinkUncheckedUpdateInput;
  joined?: Snapshot | null;
  requested?: Snapshot | null;
  joinedUnconfirmed?: boolean;
  requestedUnconfirmed?: boolean;
};
type Tx = Prisma.TransactionClient;

@Injectable()
export class TelegramBotInviteCountersService {
  constructor(private readonly prisma: PrismaService) {}

  private async lockKey(tx: Tx, chatId: string, url: string) {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${`invite:${chatId}:${url}`}, 0))`;
  }

  private async lockLink(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT "id" FROM "TelegramInviteLink" WHERE "id" = ${id} FOR UPDATE`;
    return tx.telegramInviteLink.findUniqueOrThrow({ where: { id } });
  }

  private afterRead(event: TelegramBotInviteEvent, boundary: Date | null) {
    // Telegram dates have second precision; clock drift and the read window may briefly undercount.
    return (
      !boundary ||
      event.occurredAt.getTime() > Math.floor(boundary.getTime() / 1000) * 1000
    );
  }

  private inReadWindow(
    event: TelegramBotInviteEvent,
    started: Date | null,
    finished: Date | null,
  ) {
    if (!started || !finished) return false;
    const time = event.occurredAt.getTime();
    return (
      time >= Math.floor(started.getTime() / 1000) * 1000 &&
      time <= Math.floor(finished.getTime() / 1000) * 1000
    );
  }

  private counts(link: TelegramInviteLink, events: TelegramBotInviteEvent[]) {
    let joined = link.joinedCount;
    let requested = link.requestedCount;
    let hasRequest = false;
    let hasJoin = false;
    for (const event of events) {
      if (
        event.kind === 'JOIN' &&
        this.afterRead(event, link.joinedObservedAt)
      ) {
        joined += 1;
        hasJoin = true;
      }
      if (this.afterRead(event, link.requestedObservedAt)) {
        if (event.kind === 'REQUEST') {
          requested += 1;
          hasRequest = true;
        }
        if (event.kind === 'JOIN' && link.createsJoinRequest)
          requested = Math.max(0, requested - 1);
      }
    }
    return { joined, requested, hasRequest, hasJoin };
  }

  private async initialize(tx: Tx, link: TelegramInviteLink, url: string) {
    if (link.botEventsInitializedAt) return link;
    const events = await tx.telegramBotInviteEvent.findMany({
      where: { channelId: link.telegramChannelId, url },
      orderBy: [{ occurredAt: 'asc' }, { updateId: 'asc' }],
    });
    const { joined, requested, hasRequest, hasJoin } = this.counts(
      link,
      events,
    );
    return tx.telegramInviteLink.update({
      where: { id: link.id },
      data: {
        joinedCount: joined,
        requestedCount: requested,
        botEventsInitializedAt: new Date(),
        ...(hasRequest ? { requestedObserved: false } : {}),
        ...(hasJoin ? { joinedObserved: false } : {}),
      },
    });
  }

  async record(
    event: InviteEvent,
    channels?: Array<{ id: string; workspaceId: string }>,
  ) {
    const targets =
      channels ??
      (await this.prisma.telegramChannel.findMany({
        where: {
          telegramChatId: { in: [event.chatId, `-100${event.chatId}`] },
        },
        select: { id: true, workspaceId: true },
      }));
    return (await this.recordBatch([{ event, channels: targets }]))[0];
  }

  async recordBatch(
    batch: Array<{
      event: InviteEvent;
      channels: Array<{ id: string; workspaceId: string }>;
    }>,
  ) {
    const results = batch.map(() => false);
    // Group by link so each transaction takes only one advisory lock.
    const groups = new Map<string, number[]>();
    batch.forEach(({ event, channels }, index) => {
      if (
        !channels.length ||
        event.occurredAt.getTime() < Date.now() - RETENTION_MS
      )
        return;
      const key = JSON.stringify([event.chatId, event.url, event.botId]);
      const group = groups.get(key) ?? [];
      group.push(index);
      groups.set(key, group);
    });
    for (const indices of groups.values()) {
      const first = batch[indices[0]].event;
      await this.prisma.$transaction(async (tx) => {
        await this.lockKey(tx, first.chatId, first.url);
        const inserted = await tx.telegramBotInviteEvent.createManyAndReturn({
          data: indices.flatMap((index) => {
            const { event, channels } = batch[index];
            return channels.map((channel) => ({
              ...event,
              updateId: BigInt(event.updateId),
              channelId: channel.id,
              workspaceId: channel.workspaceId,
            }));
          }),
          skipDuplicates: true,
        });
        if (!inserted.length) return;
        for (const index of indices)
          results[index] = inserted.some(
            (row) =>
              row.botId === batch[index].event.botId &&
              row.updateId === BigInt(batch[index].event.updateId),
          );
        const links = await tx.telegramInviteLink.findMany({
          where: {
            creatorTelegramUserId: first.botId,
            url: {
              in: [
                first.url,
                first.url.replace('https://t.me/+', 'https://t.me/joinchat/'),
              ],
            },
            OR: inserted.map((row) => ({
              workspaceId: row.workspaceId,
              telegramChannelId: row.channelId,
            })),
          },
          select: { id: true, telegramChannelId: true },
          orderBy: { id: 'asc' },
        });
        for (const { id, telegramChannelId } of links) {
          const link = await this.lockLink(tx, id);
          if (!link.botEventsInitializedAt) {
            await this.initialize(tx, link, first.url);
            continue;
          }
          const rows = inserted
            .filter((row) => row.channelId === telegramChannelId)
            .sort(
              (a, b) =>
                a.occurredAt.getTime() - b.occurredAt.getTime() ||
                (a.updateId < b.updateId
                  ? -1
                  : a.updateId > b.updateId
                    ? 1
                    : 0),
            );
          const requestUsers = rows
            .filter((row) => row.kind === 'REQUEST')
            .map((row) => row.telegramUserId);
          const joins = requestUsers.length
            ? await tx.telegramBotInviteEvent.findMany({
                where: {
                  channelId: telegramChannelId,
                  url: first.url,
                  telegramUserId: { in: requestUsers },
                  kind: 'JOIN',
                },
                select: {
                  telegramUserId: true,
                  occurredAt: true,
                  updateId: true,
                },
              })
            : [];
          const laterJoin = (row: TelegramBotInviteEvent) =>
            row.kind === 'REQUEST' &&
            joins.some(
              (join) =>
                join.telegramUserId === row.telegramUserId &&
                (join.occurredAt > row.occurredAt ||
                  (join.occurredAt.getTime() === row.occurredAt.getTime() &&
                    join.updateId > row.updateId)),
            );
          const insertedJoins = new Set(
            rows
              .filter((row) => row.kind === 'JOIN')
              .map((row) => row.updateId.toString()),
          );
          const { joined, requested, hasRequest, hasJoin } = this.counts(
            link,
            rows.filter(
              (row) =>
                !laterJoin(row) ||
                joins.some(
                  (join) =>
                    join.telegramUserId === row.telegramUserId &&
                    insertedJoins.has(join.updateId.toString()),
                ),
            ),
          );
          await tx.telegramInviteLink.update({
            where: { id },
            data: {
              joinedCount: joined,
              requestedCount: requested,
              ...(hasRequest ||
              (link.createsJoinRequest !== false && rows.some(
                (row) =>
                  laterJoin(row) ||
                  row.kind === 'JOIN' ||
                  this.inReadWindow(
                    row,
                    link.requestedReadStartedAt,
                    link.requestedObservedAt,
                  ),
              ))
                ? { requestedObserved: false }
                : {}),
              ...(hasJoin ||
              rows.some(
                (row) =>
                  row.kind === 'JOIN' &&
                  this.inReadWindow(
                    row,
                    link.joinedReadStartedAt,
                    link.joinedObservedAt,
                  ),
              )
                ? { joinedObserved: false }
                : {}),
            },
          });
        }
      });
    }
    return results;
  }

  async applyPending(id: string, chatId: string, url: string) {
    const canonical = normalizeTelegramInviteLink(url) ?? url;
    return this.prisma.$transaction(async (tx) => {
      await this.lockKey(tx, chatId, canonical);
      return this.initialize(tx, await this.lockLink(tx, id), canonical);
    });
  }

  async upsertSnapshot(params: UpsertSnapshot) {
    const canonical = normalizeTelegramInviteLink(params.url) ?? params.url;
    return this.prisma.$transaction(async (tx) => {
      await this.lockKey(tx, params.chatId, canonical);
      const metadata = { ...params.update };
      delete metadata.joinedCount;
      delete metadata.requestedCount;
      delete metadata.joinedObserved;
      delete metadata.requestedObserved;
      delete metadata.joinedObservedAt;
      delete metadata.requestedObservedAt;
      delete metadata.lastSyncedAt;
      const create = { ...params.create };
      delete create.joinedCount;
      delete create.requestedCount;
      delete create.joinedObserved;
      delete create.requestedObserved;
      delete create.joinedObservedAt;
      delete create.requestedObservedAt;
      delete create.lastSyncedAt;
      let link = await tx.telegramInviteLink.upsert({
        where: {
          workspaceId_telegramChannelId_url: {
            workspaceId: params.workspaceId,
            telegramChannelId: params.channelId,
            url: params.url,
          },
        },
        create,
        update: metadata,
      });
      link = await this.initialize(tx, link, canonical);
      const valid = (
        snapshot: Snapshot | null | undefined,
        previous: Date | null,
      ) =>
        Boolean(
          snapshot &&
          snapshot.startedAt <= snapshot.finishedAt &&
          snapshot.startedAt.getTime() >= Date.now() - RETENTION_MS &&
          (!previous || snapshot.finishedAt > previous),
        );
      const joined = valid(params.joined, link.joinedObservedAt)
        ? params.joined!
        : null;
      const requested = valid(params.requested, link.requestedObservedAt)
        ? params.requested!
        : null;
      if (!joined && !requested) {
        if (params.joinedUnconfirmed || params.requestedUnconfirmed)
          link = await tx.telegramInviteLink.update({
            where: { id: link.id },
            data: {
              ...(params.joinedUnconfirmed ? { joinedObserved: false } : {}),
              ...(params.requestedUnconfirmed
                ? { requestedObserved: false }
                : {}),
            },
          });
        return { link, snapshotWritten: false };
      }
      const earliest = Math.min(
        ...[joined, requested]
          .filter((value): value is Snapshot => Boolean(value))
          .map((value) => Math.floor(value.startedAt.getTime() / 1000) * 1000),
      );
      const events = await tx.telegramBotInviteEvent.findMany({
        where: {
          channelId: params.channelId,
          url: canonical,
          occurredAt: { gte: new Date(earliest) },
        },
        orderBy: [{ occurredAt: 'asc' }, { updateId: 'asc' }],
      });
      const rebased = this.counts(
        {
          ...link,
          joinedCount: joined?.value ?? link.joinedCount,
          joinedObservedAt: joined?.finishedAt ?? link.joinedObservedAt,
          requestedCount: requested?.value ?? link.requestedCount,
          requestedObservedAt:
            requested?.finishedAt ?? link.requestedObservedAt,
        },
        events,
      );
      const ambiguous = (snapshot: Snapshot, requests = false) =>
        events.some((event) =>
          (!requests || link.createsJoinRequest !== false || event.kind !== 'JOIN') &&
          this.inReadWindow(event, snapshot.startedAt, snapshot.finishedAt),
        );
      link = await tx.telegramInviteLink.update({
        where: { id: link.id },
        data: {
          ...(joined
            ? {
                joinedCount: rebased.joined,
                joinedObservedAt: joined.finishedAt,
                joinedReadStartedAt: joined.startedAt,
                joinedObserved: !ambiguous(joined) && !rebased.hasJoin,
              }
            : {}),
          ...(requested
            ? {
                requestedCount: rebased.requested,
                requestedObservedAt: requested.finishedAt,
                requestedReadStartedAt: requested.startedAt,
                requestedObserved: !ambiguous(requested, true) && !rebased.hasRequest,
              }
            : {}),
          ...(!joined && params.joinedUnconfirmed
            ? { joinedObserved: false }
            : {}),
          ...(!requested && params.requestedUnconfirmed
            ? { requestedObserved: false }
            : {}),
          ...(joined && requested ? { lastSyncedAt: new Date() } : {}),
          peakAttributedCount: Math.max(
            link.peakAttributedCount,
            (joined ? rebased.joined : link.joinedCount) +
              (requested ? rebased.requested : link.requestedCount),
          ),
        },
      });
      await tx.telegramInviteLinkSnapshot.create({
        data: {
          workspaceId: params.workspaceId,
          telegramChannelId: params.channelId,
          inviteLinkId: link.id,
          adCampaignId: link.adCampaignId,
          syncedAt: new Date(),
          joinedCount: joined ? link.joinedCount : null,
          requestedCount: requested ? link.requestedCount : null,
          isRevoked: link.isRevoked,
        },
      });
      return { link, snapshotWritten: true };
    });
  }

  async applySnapshot(
    id: string,
    chatId: string,
    url: string,
    snapshot: Snapshot | null,
  ) {
    if (!snapshot || snapshot.finishedAt.getTime() < Date.now() - RETENTION_MS)
      return;
    const canonical = normalizeTelegramInviteLink(url) ?? url;
    return this.prisma.$transaction(async (tx) => {
      await this.lockKey(tx, chatId, canonical);
      if (
        snapshot.startedAt > snapshot.finishedAt ||
        snapshot.startedAt.getTime() < Date.now() - RETENTION_MS
      )
        return;
      const link = await this.lockLink(tx, id);
      if (
        link.requestedObservedAt &&
        link.requestedObservedAt >= snapshot.finishedAt
      )
        return;
      const events = await tx.telegramBotInviteEvent.findMany({
        where: {
          channelId: link.telegramChannelId,
          url: canonical,
          occurredAt: {
            gte: new Date(
              Math.floor(snapshot.startedAt.getTime() / 1000) * 1000,
            ),
          },
        },
        orderBy: [{ occurredAt: 'asc' }, { updateId: 'asc' }],
      });
      const calculated = this.counts(
        {
          ...link,
          requestedCount: snapshot.value,
          requestedObservedAt: snapshot.finishedAt,
        },
        events,
      );
      const ambiguous = events.some((event) =>
        (link.createsJoinRequest !== false || event.kind !== 'JOIN') &&
        this.inReadWindow(event, snapshot.startedAt, snapshot.finishedAt),
      );
      return tx.telegramInviteLink.update({
        where: { id },
        data: {
          requestedCount: calculated.requested,
          requestedReadStartedAt: snapshot.startedAt,
          requestedObservedAt: snapshot.finishedAt,
          requestedObserved: !ambiguous && !calculated.hasRequest,
          botEventsInitializedAt: link.botEventsInitializedAt ?? new Date(),
        },
      });
    });
  }
}
