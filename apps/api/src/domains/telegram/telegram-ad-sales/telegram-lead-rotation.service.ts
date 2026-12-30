import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramCrmLegacyAuthorizationService } from '../telegram-crm/telegram-crm-legacy-authorization.service';
import { advertiserPhotoUrl } from '../telegram-crm/telegram-advertiser-photo.service';
import {
  rotationClients,
  rotationHandles,
  verifiedDuplicateInvites,
} from './telegram-lead-rotation';
import { addInviteHistory } from './telegram-advertiser-history-link';
import { readRotationHistory } from './telegram-lead-rotation-history';
import {
  normalizeEmail,
  normalizePhone,
  normalizeTelegramUsername,
} from './telegram-ad-sales-crm-advertiser-metrics';

const select = (workspaceId: string) =>
  ({
    id: true,
    displayName: true,
    telegramUsername: true,
    telegramPhotoUrl: true,
    totalSalesCount: true,
    leadUnitPrice: true,
    crmPeers: {
      where: { workspaceId },
      select: { photoUrl: true, username: true, telegramUserId: true },
    },
    contacts: {
      where: { workspaceId, type: 'TELEGRAM_USERNAME' },
      select: { normalizedValue: true, identityState: true },
    },
    channels: {
      where: { workspaceId, archivedAt: null },
      select: {
        id: true,
        title: true,
        photoUrl: true,
        telegramChatId: true,
        leadUnitPrice: true,
        links: {
          where: { workspaceId },
          select: {
            id: true,
            url: true,
            normalizedUrl: true,
            archivedAt: true,
          },
          orderBy: [{ addedOn: 'desc' }, { id: 'desc' }],
        },
      },
    },
  }) satisfies Prisma.TelegramAdvertiserSelect;

@Injectable()
export class TelegramLeadRotationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: TelegramCrmLegacyAuthorizationService,
  ) {}

  async list(userId: string, search?: string, selectedId?: string) {
    const scope = await this.authorization.readScope(userId);
    const query = search?.trim().replace(/^@+/, '');
    const phone =
        query && /^[+\d\s()-]+$/.test(query) ? normalizePhone(query) : null,
      email = normalizeEmail(query),
      username = normalizeTelegramUsername(query);
    const rows = await this.prisma.telegramAdvertiser.findMany({
      where: {
        ...scope,
        archivedAt: null,
        ...(query
          ? {
              OR: [
                { displayName: { contains: query, mode: 'insensitive' } },
                {
                  telegramUsername: {
                    contains: username ?? query,
                    mode: 'insensitive',
                  },
                },
                { companyName: { contains: query, mode: 'insensitive' } },
                { email: { contains: email ?? query, mode: 'insensitive' } },
                { phone: { contains: phone ?? query, mode: 'insensitive' } },
                ...(phone && phone !== query
                  ? [
                      {
                        contacts: {
                          some: {
                            workspaceId: scope.workspaceId,
                            normalizedValue: {
                              contains: phone,
                              mode: 'insensitive' as const,
                            },
                          },
                        },
                      },
                    ]
                  : []),
                {
                  contacts: {
                    some: {
                      workspaceId: scope.workspaceId,
                      normalizedValue: {
                        contains: query.toLowerCase(),
                        mode: 'insensitive',
                      },
                    },
                  },
                },
              ],
            }
          : selectedId
            ? { OR: [{ manualSalesStatus: 'LEADS' }, { id: selectedId }] }
            : { manualSalesStatus: 'LEADS' }),
      },
      select: select(scope.workspaceId),
    });
    const identities = [...new Set(rows.flatMap(rotationHandles))];
    const siblings = identities.length
      ? await this.prisma.telegramAdvertiser.findMany({
          where: {
            ...scope,
            archivedAt: null,
            id: { notIn: rows.map((row) => row.id) },
            OR: [
              {
                crmPeers: {
                  some: {
                    workspaceId: scope.workspaceId,
                    username: { in: identities, mode: 'insensitive' },
                  },
                },
              },
              {
                contacts: {
                  some: {
                    workspaceId: scope.workspaceId,
                    type: 'TELEGRAM_USERNAME',
                    identityState: 'ACTIVE',
                    normalizedValue: { in: identities, mode: 'insensitive' },
                  },
                },
              },
              {
                telegramUsername: {
                  in: identities.flatMap((name) => [name, `@${name}`]),
                  mode: 'insensitive',
                },
              },
            ],
          },
          select: select(scope.workspaceId),
        })
      : [];
    const now = new Date();
    const source = [...rows, ...siblings];
    const usage = await readRotationHistory(
      this.prisma,
      scope.workspaceId,
      source.flatMap((row) =>
        row.channels.flatMap((channel) => channel.links.map((link) => link.id)),
      ),
    );
    const prepare = (row: (typeof rows)[number]) => ({
      ...row,
      channels: row.channels.map((channel) => ({
        ...channel,
        links: channel.links.map((link) => ({
          ...link,
          placements: usage.get(link.id) ?? [],
        })),
      })),
    });
    const history = source.map(prepare);
    const visible = history.slice(0, rows.length);
    await addInviteHistory(
      this.prisma,
      scope.workspaceId,
      history.flatMap((row) =>
        row.channels.flatMap((channel) => channel.links),
      ),
      now,
      verifiedDuplicateInvites(history),
    );
    return rotationClients(
      visible.map((row) => ({
        ...row,
        telegramPhotoUrl: advertiserPhotoUrl(row),
      })),
      now,
      history,
    );
  }
}
