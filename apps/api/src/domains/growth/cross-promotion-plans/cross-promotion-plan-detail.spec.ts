import { NotFoundException } from '@nestjs/common';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';

describe('calendar promotion detail', () => {
  it('reads the selected old plan by ID within the current workspace', async () => {
    const row = {
      id: 'old-plan',
      workspaceId: 'workspace-1',
      kind: 'OWN_CHANNELS',
    };
    const findFirst = jest.fn().mockResolvedValue(row);
    const shape = jest.fn().mockResolvedValue({ ...row, title: 'Old plan' });
    const service = new CrossPromotionPlansService(
      { crossPromotionPlan: { findFirst } } as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      { shape } as never,
      {} as never,
      {} as never,
    );
    const detail = service as unknown as {
      get: (userId: string, id: string) => Promise<unknown>;
    };
    await expect(detail.get('user-1', 'old-plan')).resolves.toMatchObject({
      id: 'old-plan',
      kind: 'OWN_CHANNELS',
    });
    expect(findFirst).toHaveBeenCalledWith({
      where: { id: 'old-plan', workspaceId: 'workspace-1' },
    });
    expect(shape).toHaveBeenCalledWith('workspace-1', row);
  });

  it('does not expose a missing or another workspace plan', async () => {
    const service = new CrossPromotionPlansService(
      {
        crossPromotionPlan: { findFirst: jest.fn().mockResolvedValue(null) },
      } as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      { shape: jest.fn() } as never,
      {} as never,
      {} as never,
    );
    const detail = service as unknown as {
      get: (userId: string, id: string) => Promise<unknown>;
    };
    await expect(detail.get('user-1', 'foreign-plan')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
