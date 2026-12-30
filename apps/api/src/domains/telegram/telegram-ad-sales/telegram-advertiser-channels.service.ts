import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CLIENT_CHANNEL_NAME_REQUIRED,
  CLIENT_INVITE_LINK_EXPIRED,
  type TelegramAdvertiserChannel,
  type TelegramAdvertiserChannelInput,
  type TelegramAdvertiserChannelPage,
} from '@telegram-system/shared';
import {
  TelegramInvitePageService,
  type TelegramInvitePage,
} from '@api/telegram/shared/invites/telegram-invite-page.service';
import { TelegramInviteExpiredError } from '@api/telegram/shared/invites/telegram-invite-preview.service';
import { cutText } from '../../../common/cut-text';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  compareByFreshness,
  linkUsage,
} from './telegram-advertiser-link-usage';
import {
  readChannelAccess,
  type ChannelAccess,
} from './telegram-advertiser-channel-access';
import {
  channelTitle,
  deleteUnusedLinks,
  linkError,
  linkSelect,
  presentLink,
  refuseSavedLink,
  saveLink,
} from './telegram-advertiser-link-values';
import { findOwnChannel, pageLeadOf } from './telegram-advertiser-own-channel';
import { addInviteHistory } from './telegram-advertiser-history-link';

const channelSelect = {
  id: true,
  advertiserId: true,
  title: true,
  leadUnitPrice: true,
  leadCurrency: true,
  photoUrl: true,
  telegramChannelId: true,
  telegramChatId: true,
  archivedAt: true,
  links: {
    select: linkSelect,
    orderBy: [{ addedOn: 'desc' }, { id: 'desc' }],
  },
} satisfies Prisma.TelegramAdvertiserChannelSelect;

type ChannelRow = Prisma.TelegramAdvertiserChannelGetPayload<{
  select: typeof channelSelect;
}>;

function present(row: ChannelRow, now: Date, known?: ChannelAccess) {
  const usage = linkUsage(
    row.links.flatMap((link) => link.placements),
    now,
  );
  const channel: TelegramAdvertiserChannel = {
    id: row.id,
    advertiserId: row.advertiserId,
    title: row.title,
    leadUnitPrice: row.leadUnitPrice?.toFixed() ?? null,
    leadCurrency: row.leadCurrency,
    photoUrl: row.photoUrl ?? known?.photoUrl ?? null,
    telegramChannelId: known?.telegramChannelId ?? row.telegramChannelId,
    access: known?.access,
    // One of ours is known by the link itself, nobody chose it.
    chosen: Boolean(row.telegramChatId && !row.telegramChannelId),
    chosenTitle: known?.chosenTitle ?? null,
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

/** A positive price with its currency, or both cleared. */
function leadPriceValues(price: string | null, currency: string | null) {
  if (price === null && currency === null)
    return { leadUnitPrice: null, leadCurrency: null };
  if (
    !price ||
    !currency ||
    !/^[A-Z]{3}$/.test(currency) ||
    !/^\d{1,13}(?:\.\d{1,2})?$/.test(price) ||
    new Prisma.Decimal(price).lte(0)
  )
    throw new UnprocessableEntityException(
      'Enter a positive price and currency',
    );
  return {
    leadUnitPrice: new Prisma.Decimal(price),
    leadCurrency: currency,
  };
}

/** The channels a client advertises; the caller has already checked CRM access. */
@Injectable()
export class TelegramAdvertiserChannelsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceService: WorkspaceService,
    private readonly invitePages: TelegramInvitePageService,
  ) {}

  /** The channel advertised longest ago comes first, as its links do. */
  async list(
    userId: string,
    advertiserId: string,
    now = new Date(),
    archived = false,
  ) {
    const client = await this.client(userId, advertiserId);
    const rows = await this.prisma.telegramAdvertiserChannel.findMany({
      where: {
        ...client,
        archivedAt: archived ? { not: null } : null,
      },
      select: channelSelect,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const [access] = await Promise.all([
      readChannelAccess(this.prisma, client.workspaceId, rows),
      addInviteHistory(
        this.prisma,
        client.workspaceId,
        rows.flatMap((row) => row.links),
        now,
      ),
    ]);
    return rows
      .map((row) => present(row, now, access.get(row.id)))
      .sort((a, b) => compareByFreshness(a.usage, b.usage))
      .map(({ channel }) => channel);
  }

  /** What Telegram shows about the live channels to anyone; a channel it shows nothing about is left out. */
  async pages(
    userId: string,
    advertiserId: string,
  ): Promise<TelegramAdvertiserChannelPage[]> {
    const client = await this.client(userId, advertiserId);
    const rows = await this.prisma.telegramAdvertiserChannel.findMany({
      where: { ...client, archivedAt: null },
      select: {
        id: true,
        links: {
          where: { archivedAt: null },
          select: { url: true },
          orderBy: [{ addedOn: 'desc' }, { id: 'desc' }],
        },
      },
    });
    const found = await Promise.all(
      rows.map(async ({ id, links }) => {
        const leads = links.flatMap((link) => pageLeadOf(link.url) ?? []);
        // An old link may have stopped working: the next one leads to the same channel.
        for (const lead of leads.slice(0, 3)) {
          const page = await this.invitePages.read(lead, client.workspaceId);
          if (page)
            return [
              {
                channelId: id,
                photoUrl: page.photoUrl,
                subscribers: page.subscribers,
              },
            ];
        }
        return [];
      }),
    );
    return found.flat();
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
    const lead = own ? undefined : pageLeadOf(input.url);
    let page: TelegramInvitePage | null;
    try {
      page = lead
        ? await this.invitePages.read(lead, client.workspaceId, true)
        : null;
    } catch (error) {
      if (error instanceof TelegramInviteExpiredError)
        throw new UnprocessableEntityException({
          statusCode: 422,
          code: CLIENT_INVITE_LINK_EXPIRED,
          message: 'Invite link expired',
        });
      throw error;
    }
    const title = cutText(
      typed ?? (own?.title.trim() || page?.title || ''),
      160,
    );
    if (!title)
      throw new UnprocessableEntityException({
        statusCode: 422,
        code: CLIENT_CHANNEL_NAME_REQUIRED,
        message: 'Channel name is required',
      });
    const known = {
      photoUrl: own?.photoUrl ?? page?.photoUrl,
      telegramChatId: own?.telegramChatId,
      telegramChannelId: own?.telegramChannelId,
    };
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Links added at the same moment wait here, and the later one finds the
        // channel of the first even when its chat is not known.
        await tx.$queryRaw`SELECT "id" FROM "TelegramAdvertiser" WHERE "id" = ${advertiserId} FOR NO KEY UPDATE`;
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
    } catch (error) {
      throw linkError(error);
    }
  }

  async rename(userId: string, advertiserId: string, id: string, name: string) {
    return this.write(userId, advertiserId, id, { title: channelTitle(name) });
  }

  async setLeadPrice(
    userId: string,
    advertiserId: string,
    id: string,
    price: string | null,
    currency: string | null,
  ) {
    return this.write(
      userId,
      advertiserId,
      id,
      leadPriceValues(price, currency),
    );
  }

  async clientLeadPrice(userId: string, advertiserId: string) {
    const { workspaceId } = await this.client(userId, advertiserId);
    const row = await this.prisma.telegramAdvertiser.findFirstOrThrow({
      where: { id: advertiserId, workspaceId },
      select: { leadUnitPrice: true, leadCurrency: true },
    });
    return {
      leadUnitPrice: row.leadUnitPrice?.toFixed() ?? null,
      leadCurrency: row.leadCurrency,
    };
  }

  async setClientLeadPrice(
    userId: string,
    advertiserId: string,
    price: string | null,
    currency: string | null,
  ) {
    const data = leadPriceValues(price, currency);
    const { workspaceId } = await this.client(userId, advertiserId);
    await this.prisma.telegramAdvertiser.updateMany({
      where: { id: advertiserId, workspaceId },
      data,
    });
    return this.clientLeadPrice(userId, advertiserId);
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

  /** Deletes the channel with its links, when no deal had any of them. */
  async remove(userId: string, advertiserId: string, id: string) {
    const client = await this.client(userId, advertiserId);
    await this.prisma.$transaction(async (tx) => {
      // Nothing is added to the channel while it is being deleted.
      const [channel] = await tx.$queryRaw<
        { id: string }[]
      >`SELECT "id" FROM "TelegramAdvertiserChannel" WHERE "id" = ${id} AND "workspaceId" = ${client.workspaceId} AND "advertiserId" = ${advertiserId} FOR UPDATE`;
      if (!channel) throw new NotFoundException('Channel not found');
      await deleteUnusedLinks(tx, { ...client, advertiserChannelId: id });
      await tx.telegramAdvertiserChannel.delete({ where: { id } });
    });
    return { id };
  }

  /** Says which chat it is; a channel recognised as ours is not touched. */
  async setChat(
    userId: string,
    advertiserId: string,
    id: string,
    telegramChatId: string | null,
  ) {
    const client = await this.client(userId, advertiserId);
    await this.prisma.$transaction(async (tx) => {
      const [channel] = await tx.$queryRaw<{ telegramChatId: string | null }[]>`
        SELECT "telegramChatId" FROM "TelegramAdvertiserChannel"
        WHERE "id" = ${id} AND "workspaceId" = ${client.workspaceId}
          AND "advertiserId" = ${advertiserId} AND "telegramChannelId" IS NULL FOR UPDATE`;
      if (!channel) throw new NotFoundException('Channel not found');
      await tx.telegramAdvertiserChannel.update({
        where: { id },
        data: { telegramChatId },
      });
      if (channel.telegramChatId !== telegramChatId)
        await tx.telegramAdvertiserLink.updateMany({
          where: {
            ...client,
            advertiserChannelId: id,
            verificationStatus: 'match',
          },
          data: { verificationStatus: 'unknown' },
        });
    });
    return this.one(this.prisma, client, id);
  }

  private async write(
    userId: string,
    advertiserId: string,
    id: string,
    data: Prisma.TelegramAdvertiserChannelUpdateManyMutationInput,
    only: Prisma.TelegramAdvertiserChannelWhereInput = {},
  ) {
    const client = await this.client(userId, advertiserId);
    const { count } = await this.prisma.telegramAdvertiserChannel.updateMany({
      where: { ...only, id, ...client },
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
    const now = new Date();
    const access = await readChannelAccess(db, client.workspaceId, [row]);
    await addInviteHistory(db, client.workspaceId, row.links, now);
    return present(row, now, access.get(id)).channel;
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
