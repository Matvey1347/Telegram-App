import { CrossPromotionPlanDraftService } from './cross-promotion-plan-draft.service';

function setup() {
  const prisma = {
    icon: { findFirst: jest.fn() },
    crossPromotionPlan: {
      create: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
  };
  const workspaceService = {
    resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
  };
  const readService = {
    shape: jest.fn((_workspaceId, plan) => plan),
  };
  return {
    prisma,
    readService,
    service: new CrossPromotionPlanDraftService(
      prisma as never,
      workspaceService as never,
      readService as never,
    ),
  };
}

describe('CrossPromotionPlanDraftService', () => {
  it.each([undefined, 'draft-1'])(
    'rejects inaccessible icons before saving %s',
    async (id) => {
      const { service, prisma } = setup();
      prisma.icon.findFirst.mockResolvedValue(null);
      await expect(
        service.save(
          'user-1',
          {
            kind: 'DIRECT_MUTUAL',
            draft: { post: { iconId: 'foreign' } },
          },
          id,
        ),
      ).rejects.toThrow('Promotion icon is unavailable');
      expect(prisma.icon.findFirst).toHaveBeenCalledWith({
        where: {
          id: 'foreign',
          OR: [{ workspaceId: 'workspace-1' }, { workspaceId: null }],
        },
        select: { id: true },
      });
      expect(prisma.crossPromotionPlan.create).not.toHaveBeenCalled();
      expect(prisma.crossPromotionPlan.update).not.toHaveBeenCalled();
    },
  );

  it('preserves an accessible icon in the saved post', async () => {
    const { service, prisma } = setup();
    prisma.icon.findFirst.mockResolvedValue({ id: 'shared' });
    prisma.crossPromotionPlan.create.mockResolvedValue({ id: 'draft-1' });
    await service.save('user-1', {
      kind: 'DIRECT_MUTUAL',
      draft: { post: { iconId: 'shared' } },
    });
    expect(prisma.crossPromotionPlan.create.mock.calls).toMatchObject([
      [{ data: { publicationPost: { iconId: 'shared' } } }],
    ]);
  });

  it('saves an entirely incomplete direct mutual promotion as a database draft', async () => {
    const { service, prisma } = setup();
    prisma.crossPromotionPlan.create.mockResolvedValue({ id: 'draft-1' });

    await expect(
      service.save('user-1', { kind: 'DIRECT_MUTUAL', draft: {} }),
    ).resolves.toEqual({ id: 'draft-1' });

    expect(prisma.crossPromotionPlan.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        workspaceId: 'workspace-1',
        createdByUserId: 'user-1',
        kind: 'DIRECT_MUTUAL',
        title: 'Untitled mutual promotion',
        publisherChannelIds: [],
        partnerChannelIds: [],
        targets: [],
        status: 'DRAFT',
        publicationPost: expect.objectContaining({ formDraft: {} }),
      }),
    });
  });

  it('updates the same saved draft instead of creating a second one', async () => {
    const { service, prisma } = setup();
    prisma.crossPromotionPlan.findFirst.mockResolvedValue({
      id: 'draft-1',
      publicationPost: { formDraft: {} },
    });
    prisma.crossPromotionPlan.update.mockResolvedValue({ id: 'draft-1' });

    await service.save(
      'user-1',
      { kind: 'DIRECT_MUTUAL', draft: { title: 'Updated from mobile' } },
      'draft-1',
    );

    expect(prisma.crossPromotionPlan.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'draft-1',
          placementPostIds: { equals: [] },
        }),
      }),
    );
    expect(prisma.crossPromotionPlan.create).not.toHaveBeenCalled();
  });
  it('preserves the Telegram checkpoints of an interrupted schedule', async () => {
    const { service, prisma } = setup();
    prisma.crossPromotionPlan.findFirst.mockResolvedValue({
      id: 'draft-1',
      publicationPost: { text: 'Already sent to Telegram' },
    });
    await expect(
      service.save('user-1', { kind: 'DIRECT_MUTUAL', draft: {} }, 'draft-1'),
    ).rejects.toThrow('already started scheduling');
    expect(prisma.crossPromotionPlan.update).not.toHaveBeenCalled();
  });
});
