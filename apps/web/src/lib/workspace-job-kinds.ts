import type { QueryKey } from "@tanstack/react-query";
import type { WorkspaceJob, WorkspaceJobKind } from "@telegram-system/shared";
import type { TranslationKey } from "@/i18n/catalog";
import { crossPromotionPlanKeys } from "@/lib/features/growth/cross-promotion-plans-api";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import { leadKeys } from "@/lib/features/growth/lead-discovery-query";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import {
  telegramAccessQueryKeys,
  telegramChannelQueryKeys,
} from "@/lib/features/telegram/telegram-query-invalidation";
import {
  accountKeys,
  dashboardKeys,
  memberFinanceKeys,
  networkKeys,
  telegramAiPostingKeys,
  telegramAdSalesKeys as channelAdSaleKeys,
  telegramChannelKeys,
  telegramContentHypothesisKeys,
  telegramPostKeys,
  telegramPublicationScheduleKeys,
} from "@/lib/query-keys";

/**
 * All a section tells the shared job layer about its kind. Reading, polling,
 * toasts and local storage are never per section: see
 * docs/architecture/SERVER_JOBS.md.
 */
export type WorkspaceJobKindPresentation = {
  title: TranslationKey;
  /** Query keys to refetch once the job has finished. */
  refresh: (job: WorkspaceJob) => QueryKey[];
};

/** What a mutual promotion's posts change, however they were made. */
const crossPromotionPosts: WorkspaceJobKindPresentation = {
  title: "workspaceJobs.kind.cross_promotion.schedule",
  // What the page refreshed itself while scheduling ran in its own request.
  refresh: () => [
    // Every list of plans: the calendar's event editor reads one by kind.
    crossPromotionPlanKeys.all,
    telegramChannelKeys.lists(),
    telegramChannelKeys.cardLists(),
    telegramChannelKeys.trafficAttributions(),
    telegramPublicationScheduleKeys.calendarRoot(),
  ],
};

/** The posts of a recorded sale. The money was refreshed when it was saved. */
const adSaleCheckout: WorkspaceJobKindPresentation = {
  title: "workspaceJobs.kind.ad_sale.checkout",
  refresh: ({ subject }) => [
    telegramAdSalesKeys.listRoot(),
    subject ? telegramAdSalesKeys.detail(subject.id) : telegramAdSalesKeys.detailRoot(),
    telegramAdSalesKeys.availabilityRoot(),
    telegramAdSalesKeys.analyticsRoot(),
    telegramCrmKeys.purchasesRoot(),
    telegramPostKeys.managedRoot(),
    telegramPostKeys.managedCalendarRoot(),
    telegramChannelKeys.lists(),
    telegramChannelKeys.cardLists(),
    telegramPublicationScheduleKeys.occurrencesRoot(),
    telegramPublicationScheduleKeys.occurrencesByChannelsRoot(),
    telegramPublicationScheduleKeys.calendarRoot(),
  ],
};

/**
 * A cancelled placement no longer counts as income, so the money changes with
 * the job itself. The job does not name its channels: only what is on screen
 * is read again, the rest when it is next opened.
 */
const adSaleCancellation: WorkspaceJobKindPresentation = {
  title: "workspaceJobs.kind.ad_sale.cancel_publications",
  refresh: (job) => [
    ...adSaleCheckout.refresh(job),
    ...(job.subject ? [channelAdSaleKeys.campaignTrackingRoot(job.subject.id)] : []),
    dashboardKeys.summary(),
    accountKeys.transactions(),
    networkKeys.list(),
    telegramChannelKeys.financialSummaries(),
    telegramChannelKeys.analyticsRoot(),
    telegramCrmKeys.contactLists(),
    telegramCrmKeys.analytics(),
  ],
};

/** The edits of a deal reach its posts, its prices and its payments. */
const adSaleEdit: WorkspaceJobKindPresentation = {
  title: "workspaceJobs.kind.ad_sale.edit",
  refresh: (job) => [
    ...adSaleCancellation.refresh(job),
    // The job does not include both the old and new advertiser IDs.
    telegramCrmKeys.contactDetails(),
    accountKeys.accounts(),
    memberFinanceKeys.all(),
  ],
};

/** Posts of one channel that got another time or lost it. */
const channelPosts = (title: TranslationKey): WorkspaceJobKindPresentation => ({
  title,
  refresh: ({ subject }) => [
    ...(subject
      ? [
          telegramPostKeys.managedLists(subject.id),
          ["telegram-managed-posts", subject.id, "group-picker"],
          telegramPostKeys.managedCalendar(subject.id),
          telegramPostKeys.postGroups(subject.id),
          telegramPostKeys.linkTargets(subject.id),
          telegramPostKeys.plannerFormats(subject.id),
          telegramPostKeys.plannerSlots(subject.id),
          ["telegram-ad-availability", "telegram-posts-overlay", subject.id],
        ]
      : [telegramPostKeys.managedRoot(), telegramPostKeys.managedCalendarRoot()]),
    telegramPostKeys.postGroupRoot(),
    telegramPublicationScheduleKeys.occurrencesRoot(),
    telegramPublicationScheduleKeys.occurrencesByChannelsRoot(),
    telegramPublicationScheduleKeys.calendarRoot(),
  ],
});

/** An import file also brings groups, hypotheses, spheres and rubrics. */
const unifiedImport: WorkspaceJobKindPresentation = {
  title: "workspaceJobs.kind.posts.unified_import",
  refresh: (job) => [
    ...channelPosts("workspaceJobs.kind.posts.unified_import").refresh(job),
    ...(job.subject
      ? [
          telegramContentHypothesisKeys.list(job.subject.id),
          telegramContentHypothesisKeys.postOptions(job.subject.id),
          telegramAiPostingKeys.settings(job.subject.id),
        ]
      : []),
  ],
};

/** The same reads that a sync refreshed while the page waited for it. */
const channelSync: WorkspaceJobKindPresentation = {
  title: "workspaceJobs.kind.channels.sync",
  refresh: ({ subject }) =>
    subject
      ? telegramChannelQueryKeys(subject.id, { sourceAccessChanged: true })
      : [],
};

/** One run can change every channel: what its card and its traffic show. */
const allChannelsSync: WorkspaceJobKindPresentation = {
  title: "workspaceJobs.kind.channels.sync_all",
  refresh: () => [
    telegramChannelKeys.lists(),
    telegramChannelKeys.cardLists(),
    telegramChannelKeys.trafficAttributions(),
  ],
};

export const workspaceJobKinds: Partial<
  Record<WorkspaceJobKind, WorkspaceJobKindPresentation>
> = {
  "ad_sale.checkout": adSaleCheckout,
  "ad_sale.cancel_publications": adSaleCancellation,
  "ad_sale.edit": adSaleEdit,
  "posts.schedule_batch": channelPosts("workspaceJobs.kind.posts.schedule_batch"),
  "posts.reschedule_channel": channelPosts("workspaceJobs.kind.posts.reschedule_channel"),
  "posts.unified_import": unifiedImport,
  "posts.import_posts": channelPosts("workspaceJobs.kind.posts.import_posts"),
  "posts.import_groups": channelPosts("workspaceJobs.kind.posts.import_groups"),
  "posts.publish_group": channelPosts("workspaceJobs.kind.posts.publish_group"),
  "posts.reset_group": channelPosts("workspaceJobs.kind.posts.reset_group"),
  "posts.delete_batch": channelPosts("workspaceJobs.kind.posts.delete_batch"),
  "channels.sync": channelSync,
  "channels.sync_all": allChannelsSync,
  "channels.import_account": {
    title: "workspaceJobs.kind.channels.import_account",
    refresh: telegramAccessQueryKeys,
  },
  "crm.follow_up_mailing": {
    title: "workspaceJobs.kind.crm.follow_up_mailing",
    refresh: () => [telegramCrmKeys.contactLists(), telegramCrmKeys.inboxConversations()],
  },
  "leads.refresh_sources": {
    title: "workspaceJobs.kind.leads.refresh_sources",
    refresh: () => [leadKeys.all()],
  },
  "cross_promotion.schedule": crossPromotionPosts,
  "cross_promotion.reschedule": crossPromotionPosts,
  "cross_promotion.reschedule_publish_now": crossPromotionPosts,
  "cross_promotion.update_publication": crossPromotionPosts,
  "cross_promotion.publish_publication_now": crossPromotionPosts,
  "cross_promotion.remove": {
    ...crossPromotionPosts,
    title: "workspaceJobs.kind.cross_promotion.remove",
  },
};
