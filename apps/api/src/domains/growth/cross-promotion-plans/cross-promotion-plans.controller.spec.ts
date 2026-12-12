import { RequestMethod } from '@nestjs/common';
import {
  CrossPromotionPlanIdle,
  CrossPromotionPlansController,
} from './cross-promotion-plans.controller';

/** Every route of the controller that changes something, by guard. */
function changingRoutes() {
  const prototype =
    CrossPromotionPlansController.prototype as unknown as Record<
      string,
      object
    >;
  const routes = Object.getOwnPropertyNames(prototype)
    .filter((name) => name !== 'constructor')
    .map((name) => {
      const handler = prototype[name];
      const method = Reflect.getMetadata('method', handler) as RequestMethod;
      const guards = (Reflect.getMetadata('__guards__', handler) ??
        []) as unknown[];
      return {
        route: `${RequestMethod[method]} ${Reflect.getMetadata('path', handler) as string}`,
        changes: method !== RequestMethod.GET,
        guarded: guards.includes(CrossPromotionPlanIdle),
      };
    })
    .filter(({ changes }) => changes);
  const pick = (guarded: boolean) =>
    routes
      .filter((route) => route.guarded === guarded)
      .map(({ route }) => route)
      .sort();
  return { guarded: pick(true), open: pick(false) };
}

describe('CrossPromotionPlansController', () => {
  it('refuses every change of a plan or its posts while a job holds the plan', () => {
    expect(changingRoutes().guarded).toEqual([
      'DELETE :id',
      'PATCH :id',
      'PATCH :id/details',
      'PATCH :id/draft',
      'PATCH :id/publications/:publicationId/channels/:channelId/schedule',
      'PATCH :id/publications/:publicationId/telegram',
      'PATCH :id/publications/:publicationId/times',
      'POST :id/merge',
      'POST :id/publications/:publicationId/channels/:channelId/replace-schedule',
      'POST :id/publications/:publicationId/publish-now-stream',
      'POST :id/publish-now-stream',
      'POST :id/resume-stream',
      'POST :id/schedule-stream',
    ]);
  });

  // A new changing route must be put in one of the two lists on purpose.
  it('leaves open only routes that touch neither the placements nor the posts', () => {
    expect(changingRoutes().open).toEqual([
      // Its title, link counters and bot message do not meet a job's writes.
      'PATCH :id/title',
      'POST :id/refresh-invite-links',
      'POST :id/send-to-bot',
      // No plan yet.
      'POST drafts',
      'POST schedule-stream',
    ]);
  });
});
