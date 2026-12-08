import type { QueryClient } from "@tanstack/react-query";
import type {
  CrossPromotionRescheduleCommand,
  CrossPromotionPlan,
} from "@telegram-system/shared";
import {
  assertActiveRequestScope,
  type ApiRequestScope,
} from "@/lib/http/api-client";
import { crossPromotionLocalRescheduleApi } from "@/lib/features/growth/cross-promotion-local-reschedule-api";
import { crossPromotionPlanKeys } from "@/lib/features/growth/cross-promotion-plans-api";
import {
  telegramChannelKeys,
  telegramPublicationScheduleKeys,
} from "@/lib/query-keys";

export type PromotionRescheduleInput = Omit<
  CrossPromotionRescheduleCommand,
  "clientCommandId"
>;
export const promotionRescheduleCommandKey = (
  input: PromotionRescheduleInput,
) =>
  JSON.stringify([
    input.expectedPlanRevision,
    ...input.changes.map((change) => [
      change.publicationId,
      change.channelId,
      change.postId,
      change.originalScheduledAt,
      change.scheduledAt,
      change.expectedRevision,
    ]),
  ]);

type Result = {
  postId: string;
  channelId: string;
  publicationId: string | null;
  scheduledAt: string;
  resultRevision: string;
  publishedMessageIds?: string[];
};
export async function refreshPromotionScheduleProjection(
  client: QueryClient,
  scope: ApiRequestScope,
  planId: string,
  resultPlanRevision: string,
  results: Result[],
) {
  assertActiveRequestScope(scope);
  const fresh = await crossPromotionLocalRescheduleApi.currentPlan(
    scope,
    planId,
  );
  assertActiveRequestScope(scope);
  if (
    fresh.id !== planId ||
    !(Date.parse(fresh.updatedAt) >= Date.parse(resultPlanRevision))
  )
    throw new Error("Could not verify the confirmed promotion revision.");
  if (Date.parse(fresh.updatedAt) === Date.parse(resultPlanRevision)) {
    for (const result of results) {
      const link = fresh.placementPostIds.find(
        (item) =>
          item.managedPostId === result.postId &&
          item.telegramChannelId === result.channelId &&
          (item.publicationId ?? null) === result.publicationId,
      );
      const slots = result.publicationId
        ? fresh.publicationPost.publisherPublications?.find(
            (publication) => publication.id === result.publicationId,
          )?.placements
        : (fresh.publicationPost.publisherPlacements ??
          fresh.publisherChannelIds.map((telegramChannelId) => ({
            telegramChannelId,
            scheduledAt: fresh.scheduledAt,
          })));
      const slot = slots?.find(
        (item) => item.telegramChannelId === result.channelId,
      );
      const scheduled =
        link?.schedule &&
        Date.parse(link.schedule.scheduledAt) ===
          Date.parse(result.scheduledAt) &&
        Date.parse(link.schedule.updatedAt) >=
          Date.parse(result.resultRevision);
      const published =
        link?.publication &&
        Date.parse(link.publication.updatedAt) >=
          Date.parse(result.resultRevision) &&
        Date.parse(link.publication.publishedAt) >=
          Math.floor(Date.parse(result.scheduledAt) / 1000) * 1000 &&
        (!result.publishedMessageIds ||
          JSON.stringify(link.publication.messageIds) ===
            JSON.stringify(result.publishedMessageIds));
      if (
        !slot ||
        Date.parse(slot.scheduledAt) !== Date.parse(result.scheduledAt) ||
        (result.publishedMessageIds ? !published : !scheduled && !published)
      )
        throw new Error("Could not verify the saved promotion schedule.");
    }
  }
  client.setQueriesData<CrossPromotionPlan[]>(
    { queryKey: crossPromotionPlanKeys.combined, exact: true },
    (current) => current?.map((plan) => (plan.id === fresh.id ? fresh : plan)),
  );
  await Promise.all([
    client.invalidateQueries({ queryKey: crossPromotionPlanKeys.combined }),
    client.invalidateQueries({
      queryKey: crossPromotionPlanKeys.list(fresh.kind),
    }),
    client.invalidateQueries({
      queryKey: telegramPublicationScheduleKeys.calendarRoot(),
    }),
    client.invalidateQueries({ queryKey: telegramChannelKeys.lists() }),
    client.invalidateQueries({ queryKey: telegramChannelKeys.cardLists() }),
  ]);
}
