import { McpReadersService } from './mcp-readers.service';

describe('McpReadersService', () => {
  it('filters every list by workspace, bounds it and selects no secrets', async () => {
    const find = () => jest.fn().mockResolvedValue([]);
    const prisma = {
      telegramChannel: { findMany: find() },
      adCampaign: { findMany: find() },
      telegramAdSale: { findMany: find() },
    };
    const svc = new McpReadersService(prisma as never);
    await svc.listChannels('w1', { limit: 7 });
    await svc.listAdCampaigns('w1', { limit: 7 });
    await svc.listDeals('w1', { limit: 7 });
    for (const model of Object.values(prisma)) {
      const arg = (
        model.findMany.mock.calls as [
          {
            where: { workspaceId: string };
            take: number;
            select: Record<string, unknown>;
          },
        ][]
      )[0][0];
      expect(arg.where.workspaceId).toBe('w1');
      expect(arg.take).toBe(7);
      expect(arg.select.inviteLink).toBeUndefined();
      expect(arg.select.notes).toBeUndefined();
    }
  });
});
