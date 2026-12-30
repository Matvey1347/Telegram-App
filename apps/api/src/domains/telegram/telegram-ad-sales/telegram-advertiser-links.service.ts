import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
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
import { TelegramInvitePreviewService } from '@api/telegram/shared/invites/telegram-invite-preview.service';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';
import { verifyRegionalLink } from './telegram-regional-link-verification';
import { findOwnChannels, pageLeadOf } from './telegram-advertiser-own-channel';
import {
  ensureChannelPrimary,
  lockLinkChannels,
} from './telegram-advertiser-primary-link';

type RegionalLinkReference = {
  id: string;
  url: string;
  updatedAt: Date;
  advertiserChannelId: string | null;
  archivedAt: Date | null;
};
type RegionalChannelSnapshot = {
  id: string;
  telegramChatId: string | null;
  telegramChannelId: string | null;
  primaryLink: RegionalLinkReference | null;
  links: RegionalLinkReference[];
};
const regionalReference = (channel: RegionalChannelSnapshot) =>
  channel.primaryLink &&
  !channel.primaryLink.archivedAt &&
  channel.primaryLink.advertiserChannelId === channel.id
    ? channel.primaryLink
    : channel.links[0];

/** The links a client gave us; the caller has already checked CRM access. */
@Injectable()
export class TelegramAdvertiserLinksService {
  private readonly regionalIdentities = new Map<
    string,
    { id: string | null; until: number }
  >();
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceService: WorkspaceService,
    @Optional() private readonly invitePreview?: TelegramInvitePreviewService,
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
        channel: {
          select: {
            ...linkSelect.channel.select,
            photoUrl: Boolean(saleScope),
          },
        },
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

  async createRegional(
    userId: string,
    advertiserId: string,
    input: TelegramAdvertiserLinkInput,
  ) {
    const workspaceId = await this.client(userId, advertiserId);
    if (!input.channelId || !input.name?.trim())
      throw new BadRequestException('Channel and region name are required');
    const channel = await this.prisma.telegramAdvertiserChannel.findFirst({
      where: {
        id: input.channelId,
        workspaceId,
        advertiserId,
        archivedAt: null,
      },
      select: {
        id: true,
        telegramChatId: true,
        telegramChannelId: true,
        primaryLink: {
          select: {
            id: true,
            url: true,
            updatedAt: true,
            advertiserChannelId: true,
            archivedAt: true,
          },
        },
        links: {
          where: { archivedAt: null },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take: 1,
          select: {
            id: true,
            url: true,
            updatedAt: true,
            advertiserChannelId: true,
            archivedAt: true,
          },
        },
      },
    });
    if (!channel) throw new NotFoundException('Channel not found');
    let channelId = channel.telegramChatId;
    const first = regionalReference(channel);
    const own = await findOwnChannels(this.prisma, workspaceId, [
      input.url,
      ...(first ? [first.url] : []),
    ]);
    const candidateOwn = own(input.url);
    const targetOwnId =
      channel.telegramChannelId ??
      (first ? own(first.url)?.telegramChannelId : null);
    if (candidateOwn && targetOwnId) {
      if (candidateOwn.telegramChannelId !== targetOwnId)
        return { state: 'mismatch' as const };
      const link = await this.saveRegional(
        workspaceId,
        advertiserId,
        userId,
        input,
        'match',
        channel,
      );
      return { state: 'added' as const, verification: 'match' as const, link };
    }
    channelId ??= first ? (own(first.url)?.telegramChatId ?? null) : null;
    const expectedId = normalizeTelegramChannelId(channelId);
    const candidateId = normalizeTelegramChannelId(
      candidateOwn?.telegramChatId,
    );
    if (expectedId && candidateId) {
      if (expectedId !== candidateId) return { state: 'mismatch' as const };
      const link = await this.saveRegional(
        workspaceId,
        advertiserId,
        userId,
        input,
        'match',
        channel,
      );
      return { state: 'added' as const, verification: 'match' as const, link };
    }
    const lead = first && pageLeadOf(first.url);
    if (!channelId && first && lead && this.invitePreview) {
      const key = `${workspaceId}:${input.channelId}:${first.id}:${first.updatedAt.toISOString()}`;
      const cached = this.regionalIdentities.get(key);
      if (cached && cached.until > Date.now()) channelId = cached.id;
      else {
        const identity = await this.invitePreview.identify(lead, workspaceId);
        if (identity.state === 'flood' || identity.state === 'wait')
          return identity;
        channelId = identity.state === 'known' ? identity.channelId : null;
        if (this.regionalIdentities.size >= 1000)
          this.regionalIdentities.clear();
        this.regionalIdentities.set(key, {
          id: channelId,
          until: Date.now() + 600_000,
        });
        if (identity.state === 'known')
          await new Promise((resolve) => setTimeout(resolve, 1100));
      }
    }
    const result = await verifyRegionalLink(
      this.invitePreview,
      channelId,
      input.url,
      workspaceId,
    );
    if (
      result.state === 'mismatch' ||
      result.state === 'invalid' ||
      result.state === 'flood' ||
      result.state === 'wait'
    )
      return result;
    const link = await this.saveRegional(
      workspaceId,
      advertiserId,
      userId,
      input,
      result.state,
      channel,
    );
    return { state: 'added' as const, verification: result.state, link };
  }

  private async saveRegional(
    workspaceId: string,
    advertiserId: string,
    userId: string,
    input: TelegramAdvertiserLinkInput,
    verification: 'match' | 'unknown',
    before: RegionalChannelSnapshot,
  ) {
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        await lockLinkChannels(tx, [input.channelId]);
        const current = await tx.telegramAdvertiserChannel.findFirst({
          where: {
            id: input.channelId,
            workspaceId,
            advertiserId,
            archivedAt: null,
          },
          select: {
            id: true,
            telegramChatId: true,
            telegramChannelId: true,
            primaryLink: {
              select: {
                id: true,
                url: true,
                updatedAt: true,
                advertiserChannelId: true,
                archivedAt: true,
              },
            },
            links: {
              where: { archivedAt: null },
              orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
              take: 1,
              select: {
                id: true,
                url: true,
                updatedAt: true,
                advertiserChannelId: true,
                archivedAt: true,
              },
            },
          },
        });
        if (
          !current ||
          current.telegramChatId !== before.telegramChatId ||
          current.telegramChannelId !== before.telegramChannelId ||
          regionalReference(current)?.id !== regionalReference(before)?.id ||
          regionalReference(current)?.updatedAt.getTime() !==
            regionalReference(before)?.updatedAt.getTime()
        )
          throw new ConflictException('Channel changed; try again');
        const saved = await saveLink(
          tx,
          { workspaceId, advertiserId },
          userId,
          input,
        );
        await tx.telegramAdvertiserLink.update({
          where: { id: saved },
          data: { verificationStatus: verification },
        });
        return saved;
      });
      return this.one(workspaceId, advertiserId, id);
    } catch (error) {
      throw linkError(error);
    }
  }

  /** Adding a link the client had before brings it back with its history. */
  async create(
    userId: string,
    advertiserId: string,
    input: TelegramAdvertiserLinkInput,
  ) {
    const workspaceId = await this.client(userId, advertiserId);
    try {
      const id = await this.prisma.$transaction((tx) =>
        saveLink(tx, { workspaceId, advertiserId }, userId, input),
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
    await this.prisma
      .$transaction(async (tx) => {
        const before = await tx.telegramAdvertiserLink.findFirst({
          where: { id: linkId, workspaceId, advertiserId },
          select: { advertiserChannelId: true, verificationStatus: true },
        });
        if (!before) throw new NotFoundException('Link not found');
        if (before.verificationStatus && data.verificationStatus === null)
          data.verificationStatus = 'unknown';
        await lockLinkChannels(tx, [
          before.advertiserChannelId,
          data.advertiserChannelId,
        ]);
        const { count } = await tx.telegramAdvertiserLink.updateMany({
          where: {
            id: linkId,
            workspaceId,
            advertiserId,
            advertiserChannelId: before.advertiserChannelId,
          },
          data,
        });
        if (!count) throw new NotFoundException('Link not found');
        await ensureChannelPrimary(tx, before.advertiserChannelId);
        await ensureChannelPrimary(
          tx,
          typeof data.advertiserChannelId === 'string'
            ? data.advertiserChannelId
            : undefined,
        );
      })
      .catch((error: unknown) => {
        throw linkError(error);
      });
    return this.one(workspaceId, advertiserId, linkId);
  }

  async setArchived(
    userId: string,
    advertiserId: string,
    linkId: string,
    archived: boolean,
  ) {
    const workspaceId = await this.client(userId, advertiserId);
    await this.prisma.$transaction(async (tx) => {
      const link = await tx.telegramAdvertiserLink.findFirst({
        where: { id: linkId, workspaceId, advertiserId },
        select: { advertiserChannelId: true },
      });
      if (!link) throw new NotFoundException('Link not found');
      await lockLinkChannels(tx, [link.advertiserChannelId]);
      const { count } = await tx.telegramAdvertiserLink.updateMany({
        where: {
          id: linkId,
          workspaceId,
          advertiserId,
          advertiserChannelId: link.advertiserChannelId,
        },
        data: { archivedAt: archived ? new Date() : null },
      });
      if (!count) throw new NotFoundException('Link changed; try again');
      if (!archived && link.advertiserChannelId)
        await tx.telegramAdvertiserChannel.updateMany({
          where: { id: link.advertiserChannelId, workspaceId, advertiserId },
          data: { archivedAt: null },
        });
      await ensureChannelPrimary(tx, link.advertiserChannelId);
    });
    return this.one(workspaceId, advertiserId, linkId);
  }

  async setPrimary(userId: string, advertiserId: string, linkId: string) {
    const workspaceId = await this.client(userId, advertiserId);
    await this.prisma.$transaction(async (tx) => {
      const link = await tx.telegramAdvertiserLink.findFirst({
        where: { id: linkId, workspaceId, advertiserId },
        select: { advertiserChannelId: true },
      });
      if (!link?.advertiserChannelId)
        throw new NotFoundException('Live channel link not found');
      await lockLinkChannels(tx, [link.advertiserChannelId]);
      const { count } = await tx.telegramAdvertiserChannel.updateMany({
        where: {
          id: link.advertiserChannelId,
          workspaceId,
          advertiserId,
          archivedAt: null,
          links: {
            some: { id: linkId, workspaceId, advertiserId, archivedAt: null },
          },
        },
        data: { primaryLinkId: linkId },
      });
      if (!count) throw new NotFoundException('Live channel link not found');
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
