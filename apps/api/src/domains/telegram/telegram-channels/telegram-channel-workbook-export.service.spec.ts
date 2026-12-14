import { Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import { TelegramChannelWorkbookExportService } from './telegram-channel-workbook-export.service';
import { TelegramChannelWorkbookSheetWriter } from './telegram-channel-workbook-sheet.writer';
import { TelegramChannelWorkbookWriter } from './telegram-channel-workbook.writer';

function sheetRow(workbook: ExcelJS.Workbook, sheetName: string) {
  const sheet = workbook.getWorksheet(sheetName)!;
  return Object.fromEntries(Object.entries(sheet.getRow(1).values).map(([index, header]) => [
    header, sheet.getRow(2).getCell(Number(index)).value,
  ]));
}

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
  expect(sheetRow(workbook, 'Campaigns')).toMatchObject({ Price: 738, Currency: 'UAH', CPA: 8.2, CPM: 123 });
  expect(sheetRow(workbook, 'Campaigns')).not.toHaveProperty('Price in primary currency');
  expect(sheetRow(workbook, 'Finance Transactions')).toMatchObject({
    Amount: 18, Currency: 'USD', 'Rate note': 'Exchange rate unavailable',
  });
  expect(sheetRow(workbook, 'Finance Transactions')).not.toHaveProperty('Amount in primary currency');
  expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'channel', workspaceId: 'workspace', isActive: true } }));
  expect(prepareHistoricalRateSources.mock.calls.map(([, dates]) => [...new Set(dates)])).toEqual([
    [placementDate], [createdAt],
  ]);
});

it('exports CRM payment and placement values without adding different currencies', async () => {
  const agreed = new Date('2026-07-24T08:00:00Z');
  const paid = new Date('2026-07-25T08:00:00Z');
  const channel = { title: 'Business', adminLinks: [], dataSources: [], sourceAccesses: [] };
  const prepareHistoricalRateSources = jest.fn().mockImplementation((_workspace, dates: Date[]) =>
    new Map(dates.map((date) => [date.toISOString(), {
      getRate: (from: string) => from === 'USD' ? date === agreed ? 40 : 41 : null,
    }])),
  );
  const service = new TelegramChannelWorkbookExportService(
    {
      telegramChannel: { findFirst: async () => channel },
      workspace: { findUniqueOrThrow: async () => ({ primaryCurrency: 'USD' }) },
    } as never,
    { workspace: async () => 'workspace' } as never,
    { load: async () => ({
      channel, audience: {}, financialSummary: {}, posts: [], postSnapshots: [],
      dailyStats: [], statsPoints: [], statsSnapshots: [], audienceSnapshots: [],
      inviteLinks: [], inviteLinkSnapshots: [], promos: [], mutualPromotionParticipants: [],
      transactions: [], campaigns: [], adSales: [{
        advertiser: { id: 'client', tags: [], totalRevenueInPrimaryCurrency: new Prisma.Decimal(20) },
        createdAt: agreed,
        placements: [
          { id: 'first-placement', agreedPrice: new Prisma.Decimal(18), currency: 'USD' },
          { id: 'second-placement', agreedPrice: new Prisma.Decimal(10), currency: 'EUR' },
        ],
        payments: [{
          id: 'payment', paidAt: paid, amount: new Prisma.Decimal(12), currency: 'USD',
          allocations: [{ id: 'allocation', amount: new Prisma.Decimal(7), currency: 'USD' }],
        }],
      }],
    }) } as never,
    new TelegramChannelWorkbookWriter(new TelegramChannelWorkbookSheetWriter()),
    { prepareHistoricalRateSources, prepareRateSource: async () => ({ getRate: () => 42 }) } as never,
  );

  const { buffer } = await service.exportChannelWorkbook('user', 'channel', ['crm'], 'UAH');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as never);
  expect(sheetRow(workbook, 'CRM Clients')).toMatchObject({ 'Total revenue': 840, Currency: 'UAH' });
  expect(sheetRow(workbook, 'CRM Deals')).toMatchObject({
    'Channel amount': '10 EUR + 720 UAH', 'Rate note': 'Exchange rate unavailable',
  });
  expect(sheetRow(workbook, 'CRM Placement Posts')).toMatchObject({ 'Agreed price': 720, Currency: 'UAH' });
  expect(sheetRow(workbook, 'CRM Payments')).toMatchObject({
    Amount: 492, Currency: 'UAH', 'Allocated to channel': 287, 'Allocation currency': 'UAH',
  });
});
