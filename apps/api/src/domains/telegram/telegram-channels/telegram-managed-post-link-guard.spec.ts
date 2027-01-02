import {
  validateScheduleLinks,
  type ScheduleLinkTargets,
} from './telegram-managed-post-link-guard';
import { UnresolvedManagedPostLinksError } from './telegram-posts.errors';

it('rejects a locally scheduled target before native scheduling, but permits bot scheduling', () => {
  const post = { id: 'draft', text: '[link](tg-post:target)' };
  const targets = {
    managed: [
      {
        id: 'target',
        title: 'Target',
        status: 'SCHEDULED',
        scheduledAt: new Date('2030-01-01T10:00:00Z'),
        scheduleTargetAt: null,
        scheduleIntentTimes: [],
        telegramRemoteStatus: 'NONE',
      },
    ],
    synchronized: [],
  } as unknown as ScheduleLinkTargets;
  const time = new Date('2030-01-01T11:00:00Z');
  expect(() => validateScheduleLinks(post, time, targets)).not.toThrow();
  expect(() => validateScheduleLinks(post, time, targets, true)).toThrow(
    UnresolvedManagedPostLinksError,
  );
});
