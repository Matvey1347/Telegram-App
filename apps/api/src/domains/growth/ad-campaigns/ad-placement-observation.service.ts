import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';

import type {
  AdPlacementObservationItem,
  AdPlacementObservations,
} from '@telegram-system/shared';
import type { PaginationQueryDto } from '../../../common/pagination/pagination-query.dto';
import {
  createPaginatedResponse,
  normalizePagination,
} from '../../../common/pagination/pagination.utils';

export type AdPlacementEvidenceSource = AdPlacementObservationItem['source'];

export interface RecordAdPlacementObservation {
  adCampaignId: string;
  source: AdPlacementEvidenceSource;
  observedChannelTgId: string;
  observedMessageId: number;
  observedChannelTitle?: string | null;
  observedChannelUsername?: string | null;
  messageDate?: Date;
}

/**
 * Stores evidence that a campaign post was seen in a channel (R109, PR 2).
 * Pure persistence: no Telegram calls, timers or publication-lane involvement.
 * One row per workspace + campaign + Telegram message; later evidence only refreshes it.
 */
@Injectable()
export class AdPlacementObservationService {
  constructor(private readonly prisma: PrismaService) {}

  async record(workspaceId: string, input: RecordAdPlacementObservation) {
    const campaign = await this.prisma.adCampaign.findFirst({ where: { id: input.adCampaignId, workspaceId }, select: { id: true } });
    if (!campaign) throw new NotFoundException('Campaign not found');
    const now = new Date();
    const { observedChannelTgId, observedMessageId, messageDate } = input;
    const channel = {
      observedChannelTitle: input.observedChannelTitle,
      observedChannelUsername: input.observedChannelUsername,
    };
    return this.prisma.adPlacementObservation.upsert({
      where: { workspaceId_adCampaignId_observedChannelTgId_observedMessageId: { workspaceId, adCampaignId: input.adCampaignId, observedChannelTgId, observedMessageId } },
      create: { workspaceId, adCampaignId: input.adCampaignId, source: input.source, observedChannelTgId, observedMessageId, ...channel, messageDate: messageDate ?? null, firstObservedAt: now, lastObservedAt: now },
      update: { lastObservedAt: now, ...channel, ...(messageDate ? { messageDate } : {}), availability: 'AVAILABLE' },
    });
  }

  /**
   * Names of a channel that was just read; null clears a dropped one. A username
   * now held by this channel is removed from the one that had it before, so old
   * posts never link to someone else. Unchanged rows are not written.
   */
  async refreshChannel(
    workspaceId: string,
    observedChannelTgId: string,
    names: {
      observedChannelTitle: string | null;
      observedChannelUsername: string | null;
    },
  ) {
    const { observedChannelUsername: username } = names;
    if (username) {
      await this.prisma.adPlacementObservation.updateMany({
        where: {
          workspaceId,
          observedChannelTgId: { not: observedChannelTgId },
          observedChannelUsername: { equals: username, mode: 'insensitive' },
        },
        data: { observedChannelUsername: null },
      });
    }
    // SQL inequality skips NULL, so both sides of a nullable column are listed.
    const changed = Object.entries(names).flatMap(
      ([field, value]): Prisma.AdPlacementObservationWhereInput[] =>
        value === null
          ? [{ [field]: { not: null } }]
          : [{ [field]: null }, { [field]: { not: value } }],
    );
    await this.prisma.adPlacementObservation.updateMany({
      where: { workspaceId, observedChannelTgId, OR: changed },
      data: names,
    });
  }

  /** A message is unavailable for every campaign that referenced it. */
  markUnavailable(workspaceId: string, observedChannelTgId: string, observedMessageId: number) {
    return this.prisma.adPlacementObservation.updateMany({
      where: { workspaceId, observedChannelTgId, observedMessageId },
      data: { availability: 'UNAVAILABLE', lastObservedAt: new Date() },
    });
  }

  async listForCampaign(
    workspaceId: string,
    adCampaignId: string,
    query?: PaginationQueryDto,
  ): Promise<AdPlacementObservations> {
    const campaign = await this.prisma.adCampaign.findFirst({
      where: { id: adCampaignId, workspaceId },
      select: { id: true },
    });
    if (!campaign) throw new NotFoundException('Campaign not found');
    const pagination = normalizePagination(query);
    const where = { workspaceId, adCampaignId };
    const [rows, total] = await Promise.all([
      this.prisma.adPlacementObservation.findMany({
        where,
        skip: pagination.skip,
        take: pagination.take,
        orderBy: [
          { messageDate: { sort: 'desc', nulls: 'last' } },
          { id: 'asc' },
        ],
        select: {
          id: true,
          source: true,
          observedChannelTgId: true,
          observedMessageId: true,
          observedChannelTitle: true,
          observedChannelUsername: true,
          messageDate: true,
          firstObservedAt: true,
          lastObservedAt: true,
          availability: true,
        },
      }),
      this.prisma.adPlacementObservation.count({ where }),
    ]);
    const items = rows.map((row) => ({
      ...row,
      messageDate: row.messageDate?.toISOString() ?? null,
      firstObservedAt: row.firstObservedAt.toISOString(),
      lastObservedAt: row.lastObservedAt.toISOString(),
    }));
    return {
      coverage: 'UNKNOWN',
      ...createPaginatedResponse(items, total, pagination),
    };
  }
}
