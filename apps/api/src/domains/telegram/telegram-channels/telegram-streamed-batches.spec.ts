import { TelegramPostCalendarPlannerService } from './telegram-post-calendar-planner.service';
import { TelegramManagedPostGroupPresentationService } from './telegram-managed-post-group-presentation.service';

describe('streamed Telegram batches', () => {
  it('hydrates emoji saved by the legacy group importer', async () => {
    const service = new TelegramManagedPostGroupPresentationService({
      icon: {
        findFirst: jest.fn().mockResolvedValue({ id: 'system-icon' }),
        findMany: jest.fn().mockResolvedValue([]),
      },
    } as never);

    const [group] = await service.attachPostGroupIcons([
      { workspaceId: 'workspace-1', title: 'Heart', icon: '❤️' },
    ]);

    expect(group.iconPresentation).toMatchObject({
      type: 'unicode',
      value: '❤️',
    });
  });

  it('streams mixed auto-posting slot mutations and keeps processing failures', async () => {
    const service = Object.create(
      TelegramPostCalendarPlannerService.prototype,
    ) as TelegramPostCalendarPlannerService & {
      createSlot: jest.Mock;
      deleteSlot: jest.Mock;
    };
    service.createSlot = jest.fn().mockResolvedValue({ id: 'slot-1' });
    service.deleteSlot = jest.fn().mockRejectedValue(new Error('slot missing'));
    const progress = jest.fn();

    const result = await service.mutateSlotsBatch(
      'user-1',
      'channel-1',
      {
        items: [
          { action: 'CREATE', data: { weekday: 1, time: '10:00' } },
          { action: 'DELETE', slotId: 'missing' },
        ],
      },
      progress,
    );

    expect(result).toMatchObject({ total: 2, successCount: 1, failedCount: 1 });
    expect(progress).toHaveBeenCalledTimes(2);
  });
});
