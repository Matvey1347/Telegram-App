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
      if (
        !link?.schedule ||
        Date.parse(link.schedule.scheduledAt) !==
          Date.parse(result.scheduledAt) ||
        !(
          Date.parse(link.schedule.updatedAt) >=
          Date.parse(result.resultRevision)
        )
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
