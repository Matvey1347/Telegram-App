import { TelegramAiPostingContentModelService } from './telegram-ai-posting-content-model.service';

describe('TelegramAiPostingContentModelService', () => {
  it('ignores an untouched empty rubric draft when saving the rest of the settings', async () => {
    const tx = {
      telegramAiPostingIdea: { upsert: jest.fn() },
      telegramAiPostingRubric: { deleteMany: jest.fn(), create: jest.fn() },
      telegramAiPostingRubricLength: { createMany: jest.fn() },
      telegramAiPostingSphere: { deleteMany: jest.fn(), createMany: jest.fn() },
      telegramAiPostingLength: { deleteMany: jest.fn(), createMany: jest.fn() },
    } as any;

    await expect(new TelegramAiPostingContentModelService().replace(
      tx,
      'workspace',
      'channel',
      { rubrics: [{ id: 'draft-id', name: '', description: '', goal: '', sphereId: null }] },
    )).resolves.toBeUndefined();

    expect(tx.telegramAiPostingRubric.create).not.toHaveBeenCalled();
    expect(tx.telegramAiPostingRubric.deleteMany).toHaveBeenCalled();
  });

  it('still rejects a partially entered rubric without an ID', async () => {
    const tx = {} as any;
    await expect(new TelegramAiPostingContentModelService().replace(
      tx,
      'workspace',
      'channel',
      { rubrics: [{ name: 'Useful rubric' }] },
    )).rejects.toThrow('AI_POSTING_RUBRIC_INVALID');
  });
  it('stores spheres and rubrics under channel-scoped ids so ids copied from another database cannot collide', async () => {
    const tx = {
      telegramAiPostingIdea: { upsert: jest.fn() },
      telegramAiPostingRubric: { deleteMany: jest.fn(), create: jest.fn() },
      telegramAiPostingRubricLength: { createMany: jest.fn() },
      telegramAiPostingSphere: { deleteMany: jest.fn(), createMany: jest.fn() },
      telegramAiPostingLength: { deleteMany: jest.fn(), createMany: jest.fn() },
    } as any;
    const parent = '11111111-1111-4111-8111-111111111111';
    const child = '22222222-2222-4222-8222-222222222222';

    await new TelegramAiPostingContentModelService().replace(tx, 'workspace', 'channel', {
      spheres: [
        { id: child, parentId: parent, name: 'Child', tier: 'SECONDARY' },
        { id: parent, parentId: null, name: 'Parent', tier: 'PRIMARY' },
      ],
      rubrics: [{ id: 'r1', name: 'Rubric', sphereId: child }],
    });

    const created = tx.telegramAiPostingSphere.createMany.mock.calls.flatMap(([call]: any) => call.data);
    expect(created.map((row: any) => [row.id, row.parentId])).toEqual([
      [`channel::${parent}`, null],
      [`channel::${child}`, `channel::${parent}`],
    ]);
    expect(tx.telegramAiPostingRubric.create.mock.calls[0][0].data).toMatchObject({
      id: 'channel::r1',
      sphereId: `channel::${child}`,
    });
    // Length links are inserted separately after their rubric, never as a nested write.
    expect(tx.telegramAiPostingRubric.create.mock.calls[0][0].data).not.toHaveProperty('lengths');
    const rubricInsertOrder = tx.telegramAiPostingRubric.create.mock.invocationCallOrder[0];
    const linkInsertOrder = tx.telegramAiPostingRubricLength.createMany.mock.invocationCallOrder[0];
    expect(rubricInsertOrder).toBeLessThan(linkInsertOrder);
    const links = tx.telegramAiPostingRubricLength.createMany.mock.calls[0][0].data;
    const lengthIds = tx.telegramAiPostingLength.createMany.mock.calls[0][0].data.map((row: any) => row.id);
    expect(links.length).toBe(lengthIds.length);
    expect(links.length).toBeGreaterThan(0);
    expect(links.map((row: any) => [row.rubricId, row.lengthId])).toEqual(lengthIds.map((id: string) => ['channel::r1', id]));
  });

  it('reads scoped ids back as the ids the settings were saved with', async () => {
    const prisma = {
      telegramAiPostingIdea: { findFirst: jest.fn().mockResolvedValue(null) },
      telegramAiPostingSphere: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'channel::p', parentId: null, name: 'P', workspaceId: 'w', telegramChannelId: 'channel' },
          { id: 'channel::c', parentId: 'channel::p', name: 'C', workspaceId: 'w', telegramChannelId: 'channel' },
          { id: 'legacy', parentId: 'legacy-parent', name: 'L', workspaceId: 'w', telegramChannelId: 'channel' },
        ]),
      },
      telegramAiPostingLength: { findMany: jest.fn().mockResolvedValue([]) },
      telegramAiPostingRubric: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'channel::r', sphereId: 'channel::c', name: 'R', lengths: [], workspaceId: 'w', telegramChannelId: 'channel' },
        ]),
      },
    } as any;
    const result = await new TelegramAiPostingContentModelService().read('w', 'channel', prisma);
    expect(result.spheres.map((s: any) => [s.id, s.parentId])).toEqual([
      ['p', null], ['c', 'p'], ['legacy', 'legacy-parent'],
    ]);
    expect(result.rubrics.map((r: any) => [r.id, r.sphereId])).toEqual([['r', 'c']]);
  });
  it('saves the same UUID hierarchy for two channels against a store with a global primary key', async () => {
    const store = new Map<string, any>();
    const table = (kind: string) => ({
      deleteMany: jest.fn(async ({ where }: any) => {
        for (const [key, row] of store) if (key.startsWith(`${kind}:`) && row.telegramChannelId === where.telegramChannelId) store.delete(key);
      }),
      createMany: jest.fn(async ({ data }: any) => {
        for (const row of data) {
          if (store.has(`${kind}:${row.id}`)) throw new Error('Unique constraint failed on id');
          store.set(`${kind}:${row.id}`, row);
        }
      }),
      create: jest.fn(async ({ data }: any) => {
        if (store.has(`${kind}:${data.id}`)) throw new Error('Unique constraint failed on id');
        store.set(`${kind}:${data.id}`, { ...data, lengths: [] });
      }),
    });
    const tx = {
      telegramAiPostingIdea: { upsert: jest.fn() },
      telegramAiPostingRubric: table('rubric'),
      telegramAiPostingSphere: table('sphere'),
      telegramAiPostingLength: table('length'),
      telegramAiPostingRubricLength: { createMany: jest.fn() },
    } as any;
    const configuration = {
      spheres: [
        { id: 'uuid-child', parentId: 'uuid-parent', name: 'Child' },
        { id: 'uuid-parent', parentId: null, name: 'Parent', tier: 'PRIMARY' },
      ],
      rubrics: [{ id: 'uuid-rubric', name: 'Rubric', sphereId: 'uuid-child' }],
    };
    const service = new TelegramAiPostingContentModelService();
    await service.replace(tx, 'workspace', 'channel-a', configuration);
    await expect(service.replace(tx, 'workspace', 'channel-b', configuration)).resolves.toBeUndefined();
    await service.replace(tx, 'workspace', 'channel-a', configuration);
    expect([...store.keys()].filter((key) => key.startsWith('sphere:'))).toHaveLength(4);
  });
});
