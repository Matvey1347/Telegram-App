import { ForbiddenException } from '@nestjs/common';
import { AdCampaignsController } from './ad-campaigns.controller';

describe('AdCampaignsController authorization', () => {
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
    const observations = {
      list: jest.fn().mockResolvedValue({ items: [] }),
    };
    const placementCollection = {
      check: jest.fn().mockResolvedValue({ channels: [] }),
    };
    const authorization = {
      require: jest.fn((_u: string, key: string) => {
        if (!granted.includes(key)) throw new ForbiddenException();
        return Promise.resolve({ workspaceId: 'current' });
      }),
      can: jest.fn(async (_u: string, key: string) => granted.includes(key)),
    };
    const controller = new AdCampaignsController(
      service as never,
      {} as never,
      stream as never,
      inviteWindows as never,
      authorization as never,
      {} as never,
      observations as never,
      {} as never,
      placementCollection as never,
    );
    return {
      controller,
      service,
      inviteWindows,
      stream,
      observations,
      placementCollection,
    };
  };

  it('lets only an editor start a placement check, in the authorized workspace', async () => {
    const viewer = setup(['advertising.view']);
    await expect(
      viewer.controller.checkPlacements(user, 'c', {}),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(viewer.placementCollection.check).not.toHaveBeenCalled();
    const editor = setup(['advertising.editAny']);
    await editor.controller.checkPlacements(user, 'c', { channels: ['@one'] });
    expect(editor.placementCollection.check).toHaveBeenCalledWith(
      'current',
      'c',
      ['@one'],
    );
  });

  it('requires advertising.view and reads observations in the authorized workspace', async () => {
    const denied = setup([]);
    await expect(
      denied.controller.placementObservations(user, 'c', {}),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(denied.observations.list).not.toHaveBeenCalled();

    const reader = setup(['advertising.view']);
    await reader.controller.placementObservations(user, 'c', { page: 2 });
    expect(reader.observations.list).toHaveBeenCalledWith(
      'current',
      { adCampaignId: 'c' },
      { page: 2 },
    );
  });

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

  it('refreshes the links and their windows to the end when the page is closed', async () => {
    const { controller, service, inviteWindows, stream } = setup(['advertising.editAny']);
    service.refreshInviteLinkData.mockResolvedValue({ refreshedLinks: 2 });
    inviteWindows.refresh.mockResolvedValue(['link-2']);
    await controller.refreshInviteLinks(user, 'a1', res);
    const [, { action }] = stream.stream.mock.calls[0] as unknown as [
      unknown,
      { action: (onProgress: () => void, signal: AbortSignal) => Promise<unknown> },
    ];
    const progress = jest.fn();
    await expect(action(progress, AbortSignal.abort())).resolves.toEqual({
      refreshedLinks: 2,
      failedWindows: ['link-2'],
    });
    // The signal of the closed page is not handed on.
    expect(service.refreshInviteLinkData).toHaveBeenCalledWith('user-1', 'a1', progress);
    expect(inviteWindows.refresh).toHaveBeenCalledWith('user-1', 'a1');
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
