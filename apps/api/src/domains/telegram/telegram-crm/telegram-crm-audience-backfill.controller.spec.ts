import { TelegramCrmAudienceBackfillController } from './telegram-crm-audience-backfill.controller';

it('returns only the authorized workspace history summary', async () => {
  const authorization = {
    require: jest.fn().mockResolvedValue({ workspaceId: 'workspace' }),
  };
  const jobs = {
    status: jest.fn().mockResolvedValue({ scanned: 4, finished: true }),
  };
  const controller = new TelegramCrmAudienceBackfillController(
    authorization as never,
    jobs as never,
  );
  await expect(controller.status({ sub: 'user' } as never)).resolves.toEqual({
    scanned: 4,
    finished: true,
  });
  expect(authorization.require).toHaveBeenCalledWith(
    'user',
    'adSales.crm.viewAny',
  );
  expect(jobs.status).toHaveBeenCalledWith('workspace');
});
