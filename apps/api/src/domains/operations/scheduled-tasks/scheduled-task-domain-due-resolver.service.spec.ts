import { TelegramChannelPublicationCheckDueService } from '../../telegram/telegram-channels/telegram-channel-publication-check-due.service';
import { TelegramChannelRemindersDueService } from '../../telegram/telegram-channels/telegram-channel-reminders-due.service';
import { TelegramOverduePostAlertService } from '../../telegram/telegram-channels/telegram-overdue-post-alert.service';
import { TelegramPublisherRightsPrecheckService } from '../../telegram/telegram-channels/telegram-publisher-rights-precheck.service';
import { ScheduledTaskDomainDueResolverService } from './scheduled-task-domain-due-resolver.service';

describe('publication notification due resolution', () => {
  const early = new Date('2026-11-24T08:00:00Z');
  const late = new Date('2026-11-25T08:00:00Z');

  it.each([
    [late, early, early],
    [early, null, early],
    [null, late, late],
    [null, null, null],
  ])(
    'wakes for the earlier of coverage %p and daily check %p',
    async (coverage, check, expected) => {
      const services = new Map<unknown, unknown>([
        [TelegramChannelRemindersDueService, { nextDueAt: () => coverage }],
        [TelegramChannelPublicationCheckDueService, { nextDueAt: () => check }],
      ]);
      const resolver = new ScheduledTaskDomainDueResolverService({
        resolve: (token: unknown) => Promise.resolve(services.get(token)),
      } as never);
      expect(
        await resolver.nextDueAt('telegram.channel_reminders.due'),
      ).toEqual(expected);
    },
  );
});

describe('publisher rights pre-check due resolution', () => {
  const early = new Date('2026-11-24T08:00:00Z');
  const late = new Date('2026-11-25T08:00:00Z');

  it.each([
    [late, early, early],
    [early, null, early],
    [null, late, late],
    [null, null, null],
  ])(
    'shares the overdue lane: overdue %p, rights check %p',
    async (overdue, rights, expected) => {
      const services = new Map<unknown, unknown>([
        [TelegramOverduePostAlertService, { nextDueAt: () => overdue }],
        [TelegramPublisherRightsPrecheckService, { nextDueAt: () => rights }],
      ]);
      const resolver = new ScheduledTaskDomainDueResolverService({
        resolve: (token: unknown) => Promise.resolve(services.get(token)),
      } as never);
      expect(
        await resolver.nextDueAt('telegram.managed_posts.overdue_alert'),
      ).toEqual(expected);
    },
  );
});
