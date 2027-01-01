import { TelegramCrmAudienceRepairJobService } from './telegram-crm-audience-repair-job.service';

describe('TelegramCrmAudienceRepairJobService', () => {
  it('repairs conflicting contacts and dialogs in bounded batches', async () => {
    const prisma = { $queryRaw: jest.fn().mockResolvedValueOnce([{ id: 'contact' }]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'dialog' }]).mockResolvedValueOnce([]) };
    const repair = { repair: jest.fn().mockResolvedValue(true) };
    const service = new TelegramCrmAudienceRepairJobService(prisma as never, repair as never);
    await service.runWorkspace('workspace');
    expect(repair.repair).toHaveBeenNthCalledWith(1, 'workspace', { contactId: 'contact' });
    expect(repair.repair).toHaveBeenNthCalledWith(2, 'workspace', { conversationId: 'dialog' });
  });
});
