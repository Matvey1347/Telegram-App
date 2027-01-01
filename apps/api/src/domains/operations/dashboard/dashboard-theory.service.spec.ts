import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { DashboardTheoryService } from './dashboard-theory.service';

describe('DashboardTheoryService', () => {
  const row = {
    id: 'experiment-1',
    title: 'Postcards',
    startedOn: new Date('2026-11-01'),
    endedOn: null,
    outcome: null,
  };
  const db = {
    dashboardTheoryTest: {
      createMany: jest.fn(),
      updateManyAndReturn: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      findFirst: jest.fn(),
      updateMany: jest.fn(),
    },
  };
  const authorization = { require: jest.fn() };
  let service: DashboardTheoryService;
  beforeEach(() => {
    jest.resetAllMocks();
    authorization.require.mockResolvedValue({
      workspaceId: 'workspace-a',
      isOwner: true,
      permissionKeys: [],
    });
    db.dashboardTheoryTest.findMany.mockResolvedValue([row]);
    db.dashboardTheoryTest.create.mockResolvedValue(row);
    db.dashboardTheoryTest.findFirst.mockResolvedValue(row);
    db.dashboardTheoryTest.updateMany.mockResolvedValue({ count: 1 });
    service = new DashboardTheoryService(db as never, authorization as never);
  });

  it('pins the VP start even on an empty workspace and saves an admin correction', async () => {
    db.dashboardTheoryTest.findMany.mockResolvedValue([]);
    authorization.require.mockResolvedValue({
      workspaceId: 'w',
      isAdmin: true,
      permissionKeys: [],
    });
    const [test] = (await service.list('actor')).tests;
    expect(test.startedOn).toBe('2026-12-12');
    db.dashboardTheoryTest.updateManyAndReturn.mockResolvedValue([
      { ...row, id: test.id },
    ]);
    await service.setStart('actor', test.id, '2026-11-01');
    expect(db.dashboardTheoryTest.updateManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId: 'w',
          id: test.id,
          endedOn: null,
        },
        data: { startedOn: new Date('2026-11-01') },
      }),
    );
    await expect(
      service.setStart('actor', test.id, '2026-02-30'),
    ).rejects.toThrow(BadRequestException);
    authorization.require.mockResolvedValue({
      workspaceId: 'w',
      permissionKeys: ['advertising.manage'],
    });
    await expect(
      service.setStart('actor', test.id, '2026-11-01'),
    ).rejects.toThrow(ForbiddenException);
  });

  it('lists only this workspace and records an experiment with a real start date', async () => {
    expect(await service.list('actor')).toEqual({
      canManage: true,
      vpTestId: row.id,
      tests: [{ ...row, startedOn: '2026-11-01' }],
    });
    expect(db.dashboardTheoryTest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { workspaceId: 'workspace-a' } }),
    );
    expect(
      await service.create('actor', {
        title: ' Postcards ',
        startedOn: '2026-11-01',
      }),
    ).toMatchObject({ title: 'Postcards', outcome: null });
    expect(db.dashboardTheoryTest.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          workspaceId: 'workspace-a',
          title: 'Postcards',
          startedOn: new Date('2026-11-01'),
        },
      }),
    );
  });

  it('completes atomically, with a success or failure result', async () => {
    expect(
      await service.complete('actor', row.id, {
        endedOn: '2026-11-30',
        outcome: 'FAILURE',
      }),
    ).toMatchObject({ endedOn: '2026-11-30', outcome: 'FAILURE' });
    expect(db.dashboardTheoryTest.updateMany).toHaveBeenCalledWith({
      where: {
        id: row.id,
        workspaceId: 'workspace-a',
        endedOn: null,
        startedOn: { lte: new Date('2026-11-30') },
      },
      data: { endedOn: new Date('2026-11-30'), outcome: 'FAILURE' },
    });
    db.dashboardTheoryTest.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.complete('actor', row.id, {
        endedOn: '2026-11-30',
        outcome: 'SUCCESS',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('reopens only a completed experiment of this workspace, for managers', async () => {
    db.dashboardTheoryTest.updateManyAndReturn.mockResolvedValue([row]);
    expect(await service.reopen('actor', row.id)).toEqual({
      ...row,
      startedOn: '2026-11-01',
    });
    expect(db.dashboardTheoryTest.updateManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId: 'workspace-a',
          id: row.id,
          endedOn: { not: null },
        },
        data: { endedOn: null, outcome: null },
      }),
    );
    db.dashboardTheoryTest.updateManyAndReturn.mockResolvedValue([]);
    await expect(service.reopen('actor', 'running')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    db.dashboardTheoryTest.updateManyAndReturn.mockClear();
    authorization.require.mockResolvedValue({
      workspaceId: 'workspace-a',
      isOwner: false,
      permissionKeys: [],
    });
    await expect(service.reopen('actor', row.id)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(db.dashboardTheoryTest.updateManyAndReturn).not.toHaveBeenCalled();
  });

  it('rejects invalid dates and cross-workspace mutations', async () => {
    await expect(
      service.create('actor', { title: 'Postcards', startedOn: '2026-02-30' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.complete('actor', row.id, {
        endedOn: '2026-10-31',
        outcome: 'SUCCESS',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    db.dashboardTheoryTest.findFirst.mockResolvedValue(null);
    await expect(
      service.complete('actor', 'another-workspace-id', {
        endedOn: '2026-11-30',
        outcome: 'SUCCESS',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.dashboardTheoryTest.updateMany).not.toHaveBeenCalled();
  });

  it('prevents read-only dashboard members from changing shared experiments', async () => {
    authorization.require.mockResolvedValue({
      workspaceId: 'workspace-a',
      isOwner: false,
      permissionKeys: [],
    });
    expect(await service.list('actor')).toMatchObject({ canManage: false });
    await expect(
      service.create('actor', { title: 'Postcards', startedOn: '2026-11-01' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.dashboardTheoryTest.create).not.toHaveBeenCalled();
  });
  it('intake test hides channels without traffic access and honours a custom channel list', async () => {
    const channel = {
      telegramChannel: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ id: 'c1', title: 'Custom One' }]),
      },
      telegramInviteLinkMember: {
        count: jest.fn().mockResolvedValue(3),
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    const local = new DashboardTheoryService(
      channel as never,
      authorization as never,
    );
    authorization.require.mockResolvedValue({
      workspaceId: 'workspace-a',
      isOwner: false,
      permissionKeys: [],
      featureIds: [],
    });
    expect((await local.intakeTest('actor')).channels).toEqual([]);
    expect((await local.intakeTable('actor')).rows).toEqual([]);
    expect(channel.telegramChannel.findMany).not.toHaveBeenCalled();
    authorization.require.mockResolvedValue({
      workspaceId: 'workspace-a',
      isOwner: true,
      permissionKeys: [],
      featureIds: ['advertising', 'channels'],
    });
    const result = await local.intakeTest('actor', 'custom one|Missing');
    expect(result.channels).toMatchObject([
      { id: 'c1', admitted: 3, reachedAt: null },
    ]);
    expect(result.missing).toEqual(['Missing']);
    expect(result.startedAt).toBeNull();
  });
});
