import { Injectable, NotFoundException } from '@nestjs/common';
import type { TelegramAdvertiserChannelCreatives } from '@telegram-system/shared';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { createLeadType } from '../../growth/promos/promo-lead-catalog';
import {
  linkUsage,
  type LinkPlacement,
} from './telegram-advertiser-link-usage';

/** Which leads creatives suit a client's channel, and when each was there; the caller has already checked CRM access. */
@Injectable()
export class TelegramAdvertiserChannelCreativesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceService: WorkspaceService,
  ) {}

  async read(
    userId: string,
    advertiserId: string,
    id: string,
    now = new Date(),
  ): Promise<Omit<TelegramAdvertiserChannelCreatives, 'canEdit'>> {
    const workspaceId =
      await this.workspaceService.resolveWorkspaceIdForUser(userId);
    const channel = await this.prisma.telegramAdvertiserChannel.findFirst({
      where: { id, workspaceId, advertiserId },
      select: { promoType: { select: { name: true } } },
    });
    if (!channel) throw new NotFoundException('Channel not found');
    const placements = await this.prisma.telegramAdSalePlacement.findMany({
      where: {
        workspaceId,
        promoId: { not: null },
        advertiserLink: { workspaceId, advertiserChannelId: id },
      },
      select: {
        promoId: true,
        status: true,
        scheduledAt: true,
        publishedAt: true,
        sale: { select: { status: true } },
      },
    });
    const byPromo = new Map<string, LinkPlacement[]>();
    for (const { promoId, ...placement } of placements)
      byPromo.set(promoId!, [...(byPromo.get(promoId!) ?? []), placement]);
    return {
      promoType: channel.promoType?.name ?? null,
      used: [...byPromo].flatMap(([promoId, rows]) => {
        const { lastUsedAt, plannedAt } = linkUsage(rows, now);
        return lastUsedAt || plannedAt
          ? [
              {
                promoId,
                lastUsedAt: lastUsedAt?.toISOString() ?? null,
                plannedAt: plannedAt?.toISOString() ?? null,
              },
            ]
          : [];
      }),
    };
  }

  /** `null` takes the type back: the channel then takes any creative. */
  async setType(
    userId: string,
    advertiserId: string,
    id: string,
    type: string | null,
  ) {
    const workspaceId =
      await this.workspaceService.resolveWorkspaceIdForUser(userId);
    const where = { id, workspaceId, advertiserId };
    await this.prisma.$transaction(async (tx) => {
      const channel = await tx.telegramAdvertiserChannel.findFirst({
        where,
        select: { id: true },
      });
      if (!channel) throw new NotFoundException('Channel not found');
      // A type known only from creatives gets its catalog entry here, so a later rename keeps the choice.
      const promoTypeId =
        type === null
          ? null
          : (await createLeadType(tx, workspaceId, { name: type })).id;
      await tx.telegramAdvertiserChannel.updateMany({
        where,
        data: { promoTypeId },
      });
    });
    return this.read(userId, advertiserId, id);
  }
}
