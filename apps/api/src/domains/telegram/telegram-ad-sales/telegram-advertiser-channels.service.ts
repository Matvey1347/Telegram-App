import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  TelegramAdvertiserChannel,
  TelegramAdvertiserChannelInput,
} from '@telegram-system/shared';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  compareByFreshness,
  linkUsage,
} from './telegram-advertiser-link-usage';
import {
  channelTitle,
  linkError,
  linkSelect,
  presentLink,
  saveLink,
} from './telegram-advertiser-link-values';

const channelSelect = {
  id: true,
  advertiserId: true,
  title: true,
  photoUrl: true,
  telegramChannelId: true,
  archivedAt: true,
  links: {
    select: linkSelect,
    orderBy: [{ addedOn: 'desc' }, { id: 'desc' }],
  },
} satisfies Prisma.TelegramAdvertiserChannelSelect;

type ChannelRow = Prisma.TelegramAdvertiserChannelGetPayload<{
  select: typeof channelSelect;
}>;

function present(row: ChannelRow, now: Date) {
  const usage = linkUsage(
    row.links.flatMap((link) => link.placements),
    now,
  );
  const channel: TelegramAdvertiserChannel = {
    id: row.id,
    advertiserId: row.advertiserId,
    title: row.title,
    photoUrl: row.photoUrl,
    telegramChannelId: row.telegramChannelId,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    lastUsedAt: usage.lastUsedAt?.toISOString() ?? null,
    plannedAt: usage.plannedAt?.toISOString() ?? null,
    links: row.links
      .filter((link) => !link.archivedAt)
      .map((link) => ({ link, usage: linkUsage(link.placements, now) }))
      .sort((a, b) => compareByFreshness(a.usage, b.usage))
      .map(({ link }) => presentLink(link, now)),
  };
  return { channel, usage };
}

/** The channels a client advertises; the caller has already checked CRM access. */
@Injectable()
export class TelegramAdvertiserChannelsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceService: WorkspaceService,
  ) {}

  /** The channel advertised longest ago comes first, as its links do. */
  async list(
    userId: string,
    advertiserId: string,
    now = new Date(),
    archived = false,
  ) {
    const rows = await this.prisma.telegramAdvertiserChannel.findMany({
      where: {
        ...(await this.client(userId, advertiserId)),
        archivedAt: archived ? { not: null } : null,
      },
      select: channelSelect,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return rows
      .map((row) => present(row, now))
      .sort((a, b) => compareByFreshness(a.usage, b.usage))
      .map(({ channel }) => channel);
  }

  /** The channel and its first link are saved together or not at all. */
  async create(
    userId: string,
    advertiserId: string,
    input: TelegramAdvertiserChannelInput,
  ) {
    const client = await this.client(userId, advertiserId);
    const title = channelTitle(input.title);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const { id } = await tx.telegramAdvertiserChannel.create({
          data: { ...client, title, createdByUserId: userId },
          select: { id: true },
        });
        await saveLink(tx, client, userId, {
          channelId: id,
          url: input.url,
          name: input.linkName,
          addedOn: input.addedOn,
        });
        return this.one(tx, client, id);
      });
    } catch (error) {
      throw linkError(error);
    }
  }

  async rename(userId: string, advertiserId: string, id: string, name: string) {
    return this.write(userId, advertiserId, id, { title: channelTitle(name) });
  }

  async setArchived(
    userId: string,
    advertiserId: string,
    id: string,
    archived: boolean,
  ) {
    return this.write(userId, advertiserId, id, {
      archivedAt: archived ? new Date() : null,
    });
  }

  private async write(
    userId: string,
    advertiserId: string,
    id: string,
    data: { title?: string; archivedAt?: Date | null },
  ) {
    const client = await this.client(userId, advertiserId);
    const { count } = await this.prisma.telegramAdvertiserChannel.updateMany({
      where: { id, ...client },
      data,
    });
    if (!count) throw new NotFoundException('Channel not found');
    return this.one(this.prisma, client, id);
  }

  private async one(
    db: Prisma.TransactionClient,
    client: { workspaceId: string; advertiserId: string },
    id: string,
  ) {
    const row = await db.telegramAdvertiserChannel.findFirstOrThrow({
      where: { id, ...client },
      select: channelSelect,
    });
    return present(row, new Date()).channel;
  }

  private async client(userId: string, advertiserId: string) {
    const workspaceId =
      await this.workspaceService.resolveWorkspaceIdForUser(userId);
    const advertiser = await this.prisma.telegramAdvertiser.findFirst({
      where: { id: advertiserId, workspaceId },
      select: { id: true },
    });
    if (!advertiser) throw new NotFoundException('Client not found');
    return { workspaceId, advertiserId };
  }
}
