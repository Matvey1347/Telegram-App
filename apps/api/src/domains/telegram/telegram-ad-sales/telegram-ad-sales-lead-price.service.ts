import { Injectable } from '@nestjs/common';
import { TelegramAdSaleStatus } from '@prisma/client';
import type { TelegramAdvertiserLeadPrice } from '@telegram-system/shared';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';

/** The price per lead a client paid on their most recent leads deal, to prefill the next one. */
@Injectable()
export class TelegramAdSalesLeadPriceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceService: WorkspaceService,
  ) {}

  async lastLeadPrice(
    userId: string,
    advertiserId: string,
    currency?: string,
  ): Promise<TelegramAdvertiserLeadPrice> {
    const workspaceId =
      await this.workspaceService.resolveWorkspaceIdForUser(userId);
    const sale = await this.prisma.telegramAdSale.findFirst({
      where: {
        workspaceId,
        advertiserId,
        dealKind: 'LEADS',
        status: { not: TelegramAdSaleStatus.CANCELLED },
        leadUnitPrice: { not: null },
        ...(currency ? { settlementCurrency: currency } : {}),
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      select: { leadUnitPrice: true, settlementCurrency: true },
    });
    return {
      unitPrice: sale?.leadUnitPrice?.toString() ?? null,
      currency: sale?.settlementCurrency ?? null,
    };
  }
}
