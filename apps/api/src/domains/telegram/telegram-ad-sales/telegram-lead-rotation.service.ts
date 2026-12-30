import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramCrmLegacyAuthorizationService } from '../telegram-crm/telegram-crm-legacy-authorization.service';
import { advertiserPhotoUrl } from '../telegram-crm/telegram-advertiser-photo.service';
import { rotationClients } from './telegram-lead-rotation';
import { addInviteHistory } from './telegram-advertiser-history-link';

const select = (workspaceId: string) => ({
  id: true, displayName: true, telegramUsername: true, telegramPhotoUrl: true, totalSalesCount: true, leadUnitPrice: true,
  crmPeers: { select: { photoUrl: true } },
  channels: {
    where: { workspaceId, archivedAt: null },
    select: {
      id: true, title: true, photoUrl: true, leadUnitPrice: true,
      links: { where: { workspaceId }, select: {
        id: true, url: true, archivedAt: true,
        placements: {
          where: { workspaceId, status: { in: ['SCHEDULED', 'PUBLISHED', 'COMPLETED'] }, sale: { workspaceId, status: { not: 'CANCELLED' } } },
          select: { status: true, scheduledAt: true, publishedAt: true, sale: { select: { status: true } } },
        },
      }, orderBy: [{ addedOn: 'desc' }, { id: 'desc' }] },
    },
  },
} satisfies Prisma.TelegramAdvertiserSelect);

@Injectable()
export class TelegramLeadRotationService {
  constructor(private readonly prisma: PrismaService, private readonly authorization: TelegramCrmLegacyAuthorizationService) {}

  async list(userId: string, search?: string) {
    const scope = await this.authorization.readScope(userId);
    const query = search?.trim().replace(/^@+/, '');
    const rows = await this.prisma.telegramAdvertiser.findMany({
      where: {
        ...scope, archivedAt: null,
        ...(query ? { OR: [
          { displayName: { contains: query, mode: 'insensitive' } },
          { telegramUsername: { contains: query, mode: 'insensitive' } },
          { companyName: { contains: query, mode: 'insensitive' } },
          { email: { contains: query, mode: 'insensitive' } },
          { phone: { contains: query, mode: 'insensitive' } },
          { contacts: { some: { normalizedValue: { contains: query.toLowerCase(), mode: 'insensitive' } } } },
        ] } : { manualSalesStatus: 'LEADS' }),
      },
      select: select(scope.workspaceId),
    });
    const now = new Date();
    await addInviteHistory(this.prisma, scope.workspaceId, rows.flatMap(row => row.channels.flatMap(channel => channel.links)), now);
    return rotationClients(rows.map(row => ({ ...row, telegramPhotoUrl: advertiserPhotoUrl(row) })), now);
  }
}
