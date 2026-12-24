import { ForbiddenException } from '@nestjs/common';
import { AdPlacementPlanController } from './ad-placement-plan.controller';

describe('AdPlacementPlanController', () => {
  const user = { sub: 'user-1' } as never;
  const setup = (granted: string[]) => {
    const authorization = {
      require: jest.fn((_user: string, key: string) =>
        granted.includes(key)
          ? Promise.resolve({ workspaceId: 'current' })
          : Promise.reject(new ForbiddenException()),
      ),
    };
    const observations = { list: jest.fn() };
    const collection = { checkPlan: jest.fn() };
    const controller = new AdPlacementPlanController(
      authorization as never,
      observations as never,
      collection as never,
    );
    return { controller, observations, collection };
  };

  it('reads with view rights and checks only with edit rights, in the current workspace', async () => {
    const viewer = setup(['advertising.view']);
    await viewer.controller.list(user, 'p', {});
    expect(viewer.observations.list).toHaveBeenCalledWith(
      'current',
      { crossPromotionPlanId: 'p' },
      {},
    );
    await expect(viewer.controller.check(user, 'p', {})).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(viewer.collection.checkPlan).not.toHaveBeenCalled();
    const editor = setup(['advertising.editAny']);
    await editor.controller.check(user, 'p', { channels: ['@one'] });
    expect(editor.collection.checkPlan).toHaveBeenCalledWith('current', 'p', [
      '@one',
    ]);
  });
});
