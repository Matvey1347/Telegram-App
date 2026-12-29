import type { TranslationCatalog } from "@/i18n/types";

/** Titles, stages and outcomes of server jobs. */
const workspaceJobs = {
  "workspaceJobs.title": "Background job",
  "workspaceJobs.kind.ad_sale.checkout": "Scheduling the posts of a sale",
  "workspaceJobs.kind.ad_sale.edit": "Saving a sale",
  "workspaceJobs.kind.ad_sale.cancel_publications": "Cancelling the publications of a sale",
  "workspaceJobs.kind.cross_promotion.schedule": "Scheduling mutual promotion",
  "workspaceJobs.kind.cross_promotion.remove": "Deleting mutual promotion",
  "workspaceJobs.kind.posts.schedule_batch": "Scheduling posts",
  "workspaceJobs.kind.posts.reschedule_channel": "Checking and rescheduling posts",
  "workspaceJobs.kind.posts.unified_import": "Importing groups and posts",
  "workspaceJobs.kind.posts.import_posts": "Importing posts",
  "workspaceJobs.kind.posts.import_groups": "Importing post groups",
  "workspaceJobs.kind.posts.publish_group": "Publishing the post group",
  "workspaceJobs.kind.posts.reset_group": "Returning the group to drafts",
  "workspaceJobs.kind.posts.delete_batch": "Deleting posts",
  "workspaceJobs.kind.channels.sync": "Channel sync",
  "workspaceJobs.kind.channels.sync_all": "Sync of all channels",
  "workspaceJobs.kind.channels.import_account": "Adding channels of an account",
  "workspaceJobs.kind.crm.follow_up_mailing": "Message to those who did not reply",
  "workspaceJobs.queued": "Waiting in the queue…",
  "workspaceJobs.stopping": "Stopping…",
  "workspaceJobs.phase.VALIDATING": "Checking the data",
  "workspaceJobs.phase.DELETING": "Removing posts",
  "workspaceJobs.phase.CREATING_POSTS": "Creating posts",
  "workspaceJobs.phase.SCHEDULING": "Scheduling publications",
  "workspaceJobs.phase.PUBLISHING": "Publishing posts",
  "workspaceJobs.phase.SYNCING": "Synchronizing",
  "workspaceJobs.phase.SENDING": "Sending messages",
  "workspaceJobs.phase.SAVING": "Saving",
  "workspaceJobs.result.SUCCEEDED": "Done: {completed} of {total}",
  "workspaceJobs.result.PARTIAL": "Done {completed} of {total}, failed: {failed}",
  "workspaceJobs.result.FAILED": "Not completed: {completed} of {total} done",
  "workspaceJobs.result.CANCELLED": "Stopped: {completed} of {total} done",
} as const satisfies TranslationCatalog;

export default workspaceJobs;
