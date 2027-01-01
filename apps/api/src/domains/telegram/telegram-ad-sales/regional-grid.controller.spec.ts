import { RegionalGridController } from './regional-grid.controller';

it('requires client edit access before inspecting a regional channel', async () => {
  const authorization = {
    requireEditContact: jest.fn().mockRejectedValue(new Error('forbidden')),
  };
  const drafts = { inspect: jest.fn() };
  const controller = new RegionalGridController(
    drafts as never,
    authorization as never,
  );
  await expect(
    controller.inspect({ sub: 'user' } as never, 'client', 'draft', {
      url: 'https://t.me/channel',
      title: '',
    }),
  ).rejects.toThrow('forbidden');
  expect(drafts.inspect).not.toHaveBeenCalled();
});

it('requires client read access before returning regional grids', async () => {
  const authorization = {
    requireReadContact: jest.fn().mockRejectedValue(new Error('forbidden')),
  };
  const drafts = { list: jest.fn() };
  const controller = new RegionalGridController(
    drafts as never,
    authorization as never,
  );
  await expect(
    controller.list({ sub: 'user' } as never, 'client'),
  ).rejects.toThrow('forbidden');
  expect(drafts.list).not.toHaveBeenCalled();
});
