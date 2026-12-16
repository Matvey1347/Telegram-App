import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';

export type AdPlacementEvidenceSource = 'PUBLIC_FORWARD' | 'SEARCH' | 'MANUAL_LINK';

export interface RecordAdPlacementObservation {
  adCampaignId: string;
  source: AdPlacementEvidenceSource;
  observedChannelTgId: string;
  observedMessageId: number;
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
    return this.prisma.adPlacementObservation.upsert({
      where: { workspaceId_adCampaignId_observedChannelTgId_observedMessageId: { workspaceId, adCampaignId: input.adCampaignId, observedChannelTgId, observedMessageId } },
      create: { workspaceId, adCampaignId: input.adCampaignId, source: input.source, observedChannelTgId, observedMessageId, messageDate: messageDate ?? null, firstObservedAt: now, lastObservedAt: now },
      update: { lastObservedAt: now, ...(messageDate ? { messageDate } : {}), availability: 'AVAILABLE' },
    });
  }

  /** A message is unavailable for every campaign that referenced it. */
  markUnavailable(workspaceId: string, observedChannelTgId: string, observedMessageId: number) {
    return this.prisma.adPlacementObservation.updateMany({
      where: { workspaceId, observedChannelTgId, observedMessageId },
      data: { availability: 'UNAVAILABLE', lastObservedAt: new Date() },
    });
  }

  listForCampaign(workspaceId: string, adCampaignId: string) {
    return this.prisma.adPlacementObservation.findMany({
      where: { workspaceId, adCampaignId },
      orderBy: [{ messageDate: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
      select: { id: true, source: true, observedChannelTgId: true, observedMessageId: true, messageDate: true, firstObservedAt: true, lastObservedAt: true, availability: true },
    });
  }
}
