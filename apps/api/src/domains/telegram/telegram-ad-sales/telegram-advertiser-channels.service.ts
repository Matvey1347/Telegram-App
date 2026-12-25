import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CLIENT_CHANNEL_NAME_REQUIRED,
  type TelegramAdvertiserChannel,
  type TelegramAdvertiserChannelCheck,
  type TelegramAdvertiserChannelInput,
} from '@telegram-system/shared';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  TelegramAdvertiserChannelLookupService,
  type FoundClientChannel,
} from './telegram-advertiser-channel-lookup.service';
import {
  compareByFreshness,
  linkUsage,
} from './telegram-advertiser-link-usage';
import {
  channelTitle,
  linkError,
  linkSelect,
  presentLink,
  refuseSavedLink,
  saveLink,
} from './telegram-advertiser-link-values';

const channelSelect = {
  id: true,
  advertiserId: true,
  title: true,
  photoUrl: true,
  telegramChannelId: true,
  access: true,
  accessCheckedAt: true,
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
    access: row.access,
    accessCheckedAt: row.accessCheckedAt?.toISOString() ?? null,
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

/** A repeated click within a minute asks Telegram nothing. */
const CHECK_PAUSE_MS = 60_000;
/** An expired link says nothing about the channel's other links. */
const CHECK_LINKS = 3;

const known = (found: FoundClientChannel) => ({
  photoUrl: found.photoUrl ?? undefined,
  telegramChatId: found.telegramChatId ?? undefined,
  telegramChannelId: found.telegramChannelId ?? undefined,
  access: found.access,
});

/** The channels a client advertises; the caller has already checked CRM access. */
@Injectable()
export class TelegramAdvertiserChannelsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceService: WorkspaceService,
    private readonly lookup: TelegramAdvertiserChannelLookupService,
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

  /**
   * The channel and its first link are saved together or not at all. A link to a
   * channel the client already has goes into that channel.
   */
  async create(
    userId: string,
    advertiserId: string,
    input: TelegramAdvertiserChannelInput,
  ) {
    const client = await this.client(userId, advertiserId);
    await refuseSavedLink(this.prisma, client, input.url);
    const typed =
      input.title === undefined ? undefined : channelTitle(input.title);
    const found = await this.lookup.find(client.workspaceId, input.url, !typed);
    const title = (typed ?? found.title?.trim())?.slice(0, 160);
    if (!title)
      throw new UnprocessableEntityException({
        statusCode: 422,
        code: CLIENT_CHANNEL_NAME_REQUIRED,
        problem: found.problem ?? 'UNAVAILABLE',
        message: 'Channel name is required',
      });
    try {
      return await this.prisma.$transaction(async (tx) => {
        const { telegramChatId } = found;
        const same = telegramChatId
          ? await tx.telegramAdvertiserChannel.findFirst({
              where: { ...client, telegramChatId },
              select: { id: true },
            })
          : null;
        const { id } = same
          ? await tx.telegramAdvertiserChannel.update({
              where: { id: same.id },
              data: { ...known(found), archivedAt: null },
              select: { id: true },
            })
          : await tx.telegramAdvertiserChannel.create({
              data: {
                ...client,
                ...known(found),
                title,
                accessCheckedAt: found.access ? new Date() : null,
                createdByUserId: userId,
              },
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

  /** Avatar, chat and access as Telegram shows them now; the saved name stays. */
  async check(
    userId: string,
    advertiserId: string,
    id: string,
    now = new Date(),
  ): Promise<TelegramAdvertiserChannelCheck> {
    const client = await this.client(userId, advertiserId);
    const channel = await this.one(this.prisma, client, id);
    if (await this.foundInOurList(client, id))
      return {
        channel: await this.one(this.prisma, client, id),
        problem: null,
      };
    const { count } = await this.prisma.telegramAdvertiserChannel.updateMany({
      where: {
        id,
        OR: [
          { accessCheckedAt: null },
          { accessCheckedAt: { lt: new Date(now.getTime() - CHECK_PAUSE_MS) } },
        ],
      },
      data: { accessCheckedAt: now },
    });
    if (!count) return { channel, problem: null };
    let found: FoundClientChannel = { problem: 'NOT_FOUND' };
    for (const link of channel.links.slice(0, CHECK_LINKS)) {
      found = await this.lookup.find(client.workspaceId, link.url);
      if (found.title || !['EXPIRED', 'NOT_FOUND'].includes(found.problem!))
        break;
    }
    if (found.title) {
      const data = known(found);
      // The same chat saved as two channels before we could see it: this one stays without the id.
      const taken =
        data.telegramChatId &&
        (await this.prisma.telegramAdvertiserChannel.findFirst({
          where: {
            ...client,
            telegramChatId: data.telegramChatId,
            id: { not: id },
          },
          select: { id: true },
        }));
      await this.prisma.telegramAdvertiserChannel.updateMany({
        where: { id, ...client },
        data: taken ? { ...data, telegramChatId: undefined } : data,
      });
    }
    return {
      channel: await this.one(this.prisma, client, id),
      problem: found.problem ?? null,
    };
  }

  /** Just added to Nexeloq: seen at once, however recently Telegram was asked. */
  private async foundInOurList(
    client: { workspaceId: string; advertiserId: string },
    id: string,
  ) {
    const row = await this.prisma.telegramAdvertiserChannel.findFirst({
      where: { id, ...client, telegramChannelId: null },
      select: { telegramChatId: true },
    });
    if (!row?.telegramChatId) return false;
    const own = await this.lookup.ownByChat(
      client.workspaceId,
      row.telegramChatId,
    );
    if (!own) return false;
    await this.prisma.telegramAdvertiserChannel.updateMany({
      where: { id, ...client },
      data: { telegramChannelId: own.telegramChannelId },
    });
    return true;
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
    const row = await db.telegramAdvertiserChannel.findFirst({
      where: { id, ...client },
      select: channelSelect,
    });
    if (!row) throw new NotFoundException('Channel not found');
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
