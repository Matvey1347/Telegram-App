import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { TelegramAdvertiserLinkInput } from '@telegram-system/shared';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  compareByFreshness,
  linkUsage,
} from './telegram-advertiser-link-usage';
import {
  deleteUnusedLinks,
  linkError,
  linkSelect,
  linkValues,
  liveLink,
  presentLink,
  saveLink,
} from './telegram-advertiser-link-values';

import { saleCardIds } from './telegram-advertiser-link-rules';
import { addInviteHistory } from './telegram-advertiser-history-link';

/** The links a client gave us; the caller has already checked CRM access. */
@Injectable()
export class TelegramAdvertiserLinksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceService: WorkspaceService,
  ) {}

  async list(
    userId: string,
    advertiserId: string,
    now = new Date(),
    archived = false,
    saleScope?: { ownerMemberId?: string },
  ) {
    const workspaceId = await this.client(userId, advertiserId);
    const rows = await this.prisma.telegramAdvertiserLink.findMany({
      where: {
        workspaceId,
        advertiserId: saleScope
          ? {
              in: await saleCardIds(
                this.prisma,
                workspaceId,
                advertiserId,
                saleScope.ownerMemberId,
              ),
            }
          : advertiserId,
        ...(archived ? { NOT: liveLink } : liveLink),
      },
      select: {
        ...linkSelect,
        channel: { select: { title: true, photoUrl: Boolean(saleScope) } },
      },
      orderBy: [{ addedOn: 'desc' }, { id: 'desc' }],
    });
    if (saleScope)
      await addInviteHistory(
        this.prisma,
        workspaceId,
        rows.filter((row) => row.advertiserChannelId),
        now,
      );
    return rows
      .map((row) => ({ row, usage: linkUsage(row.placements, now) }))
      .sort((a, b) => compareByFreshness(a.usage, b.usage))
      .map(({ row }) => ({
        ...presentLink(row, now),
        ...(row.channel?.photoUrl && { channelPhotoUrl: row.channel.photoUrl }),
      }));
  }

  /** Adding a link the client had before brings it back with its history. */
  async create(
    userId: string,
    advertiserId: string,
    input: TelegramAdvertiserLinkInput,
  ) {
    const workspaceId = await this.client(userId, advertiserId);
    try {
      const id = await saveLink(
        this.prisma,
        { workspaceId, advertiserId },
        userId,
        input,
      );
      return this.one(workspaceId, advertiserId, id);
    } catch (error) {
      throw linkError(error);
    }
  }

  async update(
    userId: string,
    advertiserId: string,
    linkId: string,
    input: Partial<TelegramAdvertiserLinkInput>,
  ) {
    const workspaceId = await this.client(userId, advertiserId);
    const data = await linkValues(
      this.prisma,
      { workspaceId, advertiserId },
      input,
    );
    if (data.channelName && !data.advertiserChannelId) {
      const link = await this.prisma.telegramAdvertiserLink.findFirst({
        where: { id: linkId, workspaceId, advertiserId },
        select: { channel: { select: { title: true } } },
      });
      // The link shows its channel's name: another one here would vanish.
      if (link?.channel && link.channel.title !== data.channelName)
        throw new BadRequestException('Rename the channel itself');
    }
    await this.write(workspaceId, advertiserId, linkId, data);
    return this.one(workspaceId, advertiserId, linkId);
  }

  async setArchived(
    userId: string,
    advertiserId: string,
    linkId: string,
    archived: boolean,
  ) {
    const workspaceId = await this.client(userId, advertiserId);
    await this.write(workspaceId, advertiserId, linkId, {
      archivedAt: archived ? new Date() : null,
    });
    // A link of an archived channel is wanted again: so is the channel.
    if (!archived)
      await this.prisma.telegramAdvertiserChannel.updateMany({
        where: { workspaceId, advertiserId, links: { some: { id: linkId } } },
        data: { archivedAt: null },
      });
    return this.one(workspaceId, advertiserId, linkId);
  }

  /** Only a link no deal had; the channel stays, even without links. */
  async remove(userId: string, advertiserId: string, linkId: string) {
    const workspaceId = await this.client(userId, advertiserId);
    const count = await this.prisma.$transaction((tx) =>
      deleteUnusedLinks(tx, { id: linkId, workspaceId, advertiserId }),
    );
    if (!count) throw new NotFoundException('Link not found');
    return { id: linkId };
  }

  private async write(
    workspaceId: string,
    advertiserId: string,
    id: string,
    data: Prisma.TelegramAdvertiserLinkUncheckedUpdateManyInput,
  ) {
    try {
      const { count } = await this.prisma.telegramAdvertiserLink.updateMany({
        where: { id, workspaceId, advertiserId },
        data,
      });
      if (!count) throw new NotFoundException('Link not found');
    } catch (error) {
      throw linkError(error);
    }
  }

  private async one(workspaceId: string, advertiserId: string, id: string) {
    const row = await this.prisma.telegramAdvertiserLink.findFirstOrThrow({
      where: { id, workspaceId, advertiserId },
      select: linkSelect,
    });
    return presentLink(row, new Date());
  }

  private async client(userId: string, advertiserId: string) {
    const workspaceId =
      await this.workspaceService.resolveWorkspaceIdForUser(userId);
    const advertiser = await this.prisma.telegramAdvertiser.findFirst({
      where: { id: advertiserId, workspaceId },
      select: { id: true },
    });
    if (!advertiser) throw new NotFoundException('Client not found');
    return workspaceId;
  }
}
