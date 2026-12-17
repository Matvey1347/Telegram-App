import { ForbiddenException } from '@nestjs/common';
import { AdCampaignsController } from './ad-campaigns.controller';

describe('AdCampaignsController write authorization', () => {
  const user = { sub: 'user-1' } as never;
  const res = {} as never;
  const setup = (granted: string[]) => {
    const service = {
      create: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
      remove: jest.fn().mockResolvedValue({}),
      updateAnalyticsInput: jest.fn().mockResolvedValue({}),
      recalculateAnalytics: jest.fn().mockResolvedValue({}),
      refreshInviteLinkData: jest.fn().mockResolvedValue({}),
    };
    const inviteWindows = {
      set: jest.fn().mockResolvedValue({}),
      refresh: jest.fn().mockResolvedValue({}),
    };
    const stream = { stream: jest.fn(async () => undefined) };
    const authorization = {
      can: jest.fn(async (_u: string, key: string) => granted.includes(key)),
    };
    const controller = new AdCampaignsController(
      service as never,
      {} as never,
      stream as never,
      inviteWindows as never,
      authorization as never,
      {} as never,
    );
    return { controller, service, inviteWindows, stream };
  };

  it('investor (advertising.view only) cannot write campaigns', async () => {
    const { controller, service, inviteWindows, stream } = setup(['advertising.view']);
    const d = {} as never;
    const denied = (p: Promise<unknown>) => expect(p).rejects.toBeInstanceOf(ForbiddenException);
    await denied(controller.create(user, d));
    await denied(controller.update(user, 'a1', d));
    await denied(controller.remove(user, 'a1'));
    await denied(controller.updateAnalyticsInput(user, 'a1', d));
    await denied(controller.recalculateAnalytics(user, 'a1'));
    await denied(controller.setInviteLinkWindows(user, 'a1', d));
    await denied(controller.refreshInviteLinkWindows(user, 'a1'));
    await denied(controller.refreshInviteLinks(user, 'a1', res));
    expect(Object.values(service).every((f) => f.mock.calls.length === 0)).toBe(true);
    expect(inviteWindows.set).not.toHaveBeenCalled();
    expect(stream.stream).not.toHaveBeenCalled();
  });

  it('own-scoped grants cannot edit or delete a campaign of another member', async () => {
    const { controller, service } = setup(['advertising.create', 'advertising.editOwn', 'advertising.deleteOwn']);
    await controller.create(user, {} as never);
    expect(service.create).toHaveBeenCalled();
    await expect(controller.update(user, 'a1', {} as never)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.remove(user, 'a1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.update).not.toHaveBeenCalled();
    expect(service.remove).not.toHaveBeenCalled();
  });

  it('Any grants allow edit and delete', async () => {
    const { controller, service } = setup(['advertising.editAny', 'advertising.deleteAny']);
    await controller.update(user, 'a1', {} as never);
    await controller.remove(user, 'a1');
    expect(service.update).toHaveBeenCalled();
    expect(service.remove).toHaveBeenCalled();
  });
});
