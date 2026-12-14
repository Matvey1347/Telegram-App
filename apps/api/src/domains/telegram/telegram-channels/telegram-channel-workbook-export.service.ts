import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { adCampaignValuationDate } from '../../growth/ad-campaign-valuation-date';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import {
  telegramChannelWorkbookInclude,
  TelegramChannelWorkbookDataService,
} from './telegram-channel-workbook-data.service';
import { valueWorkbookRows } from './telegram-channel-workbook-money';
import { TelegramChannelWorkbookWriter } from './telegram-channel-workbook.writer';
import {
  TELEGRAM_CHANNEL_EXPORT_SECTIONS,
  type TelegramChannelExportSection,
} from '@telegram-system/shared';

@Injectable()
export class TelegramChannelWorkbookExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: TelegramChannelsSupportService,
    private readonly data: TelegramChannelWorkbookDataService,
    private readonly writer: TelegramChannelWorkbookWriter,
    private readonly conversion: CurrencyConversionService,
  ) {}
  async exportChannelWorkbook(
    userId: string,
    channelId: string,
    sections?: string[],
    displayCurrency?: string,
  ) {
    if (displayCurrency !== undefined && (typeof displayCurrency !== 'string' || !/^[A-Z]{3}$/.test(displayCurrency))) {
      throw new BadRequestException('Invalid display currency');
    }
    const workspaceId = await this.support.workspace(userId);
    const channel = await this.prisma.telegramChannel.findFirst({
      where: { id: channelId, workspaceId, isActive: true },
      include: telegramChannelWorkbookInclude,
    });
    if (!channel) throw new NotFoundException('Telegram channel not found');
    const selectedSections = sections?.filter(
      (section): section is TelegramChannelExportSection =>
        TELEGRAM_CHANNEL_EXPORT_SECTIONS.some((allowed) => allowed === section),
    );
    const requested = selectedSections?.length ? selectedSections : undefined;
    const data = await this.data.load(workspaceId, channel);
    if (!requested || requested.includes('ads') || requested.includes('finance')) {
      const currency = displayCurrency ?? (await this.prisma.workspace.findUniqueOrThrow({
        where: { id: workspaceId },
        select: { primaryCurrency: true },
      })).primaryCurrency;
      if (!requested || requested.includes('ads')) {
        data.campaigns = await valueWorkbookRows(
          this.conversion, workspaceId, currency, data.campaigns, (row) => adCampaignValuationDate(row),
          ['price', 'cpa', 'cpm', 'activeCpa', 'cappedActiveCpa'],
        );
      }
      if (!requested || requested.includes('finance')) {
        data.transactions = await valueWorkbookRows(
          this.conversion, workspaceId, currency, data.transactions, (row) => row.date, ['amount'],
        );
      }
    }
    return this.writer.build(data, requested);
  }
}
