import { Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import { TelegramChannelWorkbookExportService } from './telegram-channel-workbook-export.service';
import { TelegramChannelWorkbookSheetWriter } from './telegram-channel-workbook-sheet.writer';
import { TelegramChannelWorkbookWriter } from './telegram-channel-workbook.writer';

it('exports one dated amount and keeps a marked original amount when no rate is available', async () => {
  const placementDate = new Date('2026-07-26T08:00:00Z');
  const createdAt = new Date('2026-07-24T08:00:00Z');
  const channel = { title: 'Business', adminLinks: [], dataSources: [], sourceAccesses: [] };
  const findFirst = jest.fn().mockResolvedValue(channel);
  const prepareHistoricalRateSources = jest.fn().mockImplementation((_workspace, dates: Date[]) =>
    new Map(dates.map((date) => [date.toISOString(), {
      getRate: () => date === placementDate ? 41 : null,
    }])),
  );
  const service = new TelegramChannelWorkbookExportService(
    { telegramChannel: { findFirst } } as never,
    { workspace: async () => 'workspace' } as never,
    { load: async () => ({
      channel, audience: {}, financialSummary: {}, posts: [], postSnapshots: [],
      dailyStats: [], statsPoints: [], statsSnapshots: [], audienceSnapshots: [],
      inviteLinks: [], inviteLinkSnapshots: [], promos: [], mutualPromotionParticipants: [], adSales: [],
      campaigns: [{
        id: 'campaign', title: 'Placement', placementDate, createdAt, currency: 'USD',
        price: new Prisma.Decimal(18), cpa: new Prisma.Decimal('0.2'), cpm: new Prisma.Decimal(3),
      }],
      transactions: [{ id: 'transaction', date: createdAt, amount: new Prisma.Decimal(18), currency: 'USD' }],
    }) } as never,
    new TelegramChannelWorkbookWriter(new TelegramChannelWorkbookSheetWriter()),
    { prepareHistoricalRateSources } as never,
  );

  const { buffer } = await service.exportChannelWorkbook('user', 'channel', ['ads', 'finance'], 'UAH');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as never);
  const sheetRow = (sheetName: string) => {
    const sheet = workbook.getWorksheet(sheetName)!;
    const fields = Object.entries(sheet.getRow(1).values).map(([index, header]) => [
      header, sheet.getRow(2).getCell(Number(index)).value,
    ]);
    return Object.fromEntries(fields);
  };
  expect(sheetRow('Campaigns')).toMatchObject({ Price: 738, Currency: 'UAH', CPA: 8.2, CPM: 123 });
  expect(sheetRow('Campaigns')).not.toHaveProperty('Price in primary currency');
  expect(sheetRow('Finance Transactions')).toMatchObject({
    Amount: 18, Currency: 'USD', 'Rate note': 'Exchange rate unavailable',
  });
  expect(sheetRow('Finance Transactions')).not.toHaveProperty('Amount in primary currency');
  expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'channel', workspaceId: 'workspace', isActive: true } }));
  expect(prepareHistoricalRateSources.mock.calls.map(([, dates]) => [...new Set(dates)])).toEqual([
    [placementDate], [createdAt],
  ]);
});
