import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CLIENT_CHANNEL_NAME_REQUIRED,
  type TelegramAdvertiserChannel,
  type TelegramAdvertiserChannelInput,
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
  refuseSavedLink,
  saveLink,
} from './telegram-advertiser-link-values';
import { findOwnChannel } from './telegram-advertiser-own-channel';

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

const taken = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002';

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
    const own = await findOwnChannel(
      this.prisma,
      client.workspaceId,
      input.url,
    );
    const title = (typed ?? own?.title.trim())?.slice(0, 160);
    if (!title)
      throw new UnprocessableEntityException({
        statusCode: 422,
        code: CLIENT_CHANNEL_NAME_REQUIRED,
        message: 'Channel name is required',
      });
    const known = {
      photoUrl: own?.photoUrl,
      telegramChatId: own?.telegramChatId,
      telegramChannelId: own?.telegramChannelId,
    };
    const save = () =>
      this.prisma.$transaction(async (tx) => {
        const same = own
          ? await tx.telegramAdvertiserChannel.findFirst({
              where: {
                ...client,
                OR: [
                  { telegramChannelId: own.telegramChannelId },
                  ...(own.telegramChatId
                    ? [{ telegramChatId: own.telegramChatId }]
                    : []),
                ],
              },
              select: { id: true },
            })
          : null;
        const { id } = same
          ? await tx.telegramAdvertiserChannel.update({
              where: { id: same.id },
              data: { ...known, archivedAt: null },
              select: { id: true },
            })
          : await tx.telegramAdvertiserChannel.create({
              data: {
                ...client,
                ...known,
                title,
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
    try {
      return await save().catch((error: unknown) => {
        // Another link to this chat has just made its channel: go into it.
        if (own && taken(error)) return save();
        throw error;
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
