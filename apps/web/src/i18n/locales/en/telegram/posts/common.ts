import type { TranslationCatalog } from "@/i18n/types";

const messages = {
  "telegram.posts.autopilotReport.previous": "Previous post",
  "telegram.posts.autopilotReport.next": "Next post",
  "telegram.posts.autopilotReport.position": "Post {index} of {count}",
  "telegram.posts.autopilotReport.title": "Posts from the Autopilot run",
  "telegram.posts.autopilotReport.unavailable":
    "Posts from this run are unavailable.",
  "telegram.posts.title": "Telegram posts",
  "telegram.posts.subtitle":
    "Create drafts, publish now, or schedule directly in Telegram",
  "telegram.posts.tabs.posts": "Posts",
  "telegram.posts.tabs.groups": "Groups",
  "telegram.posts.tabs.editor": "Editor",
  "telegram.posts.tabs.calendar": "Calendar",
  "telegram.posts.summary.channel": "Channel",
  "telegram.posts.summary.drafts": "Drafts",
  "telegram.posts.summary.bot": "Scheduled via bot",
  "telegram.posts.summary.until": "{count} until {date}",
  "telegram.posts.summary.inTelegram": "{count} more in Telegram itself",
  "telegram.posts.summary.unknownSender": "{count} more without a sender",
  "telegram.posts.summary.none": "none",
  "telegram.posts.summary.cost": "Post price, {days} days",
  "telegram.posts.summary.costNone": "no data",
  "telegram.posts.summary.costPartial": "some posts have no price",
  "telegram.posts.summary.error": "Could not load the summary.",
  "telegram.posts.summary.empty": "No channels yet",
  "telegram.posts.channelActions": "Channel actions",
  "telegram.posts.newPost": "New post",
  "telegram.posts.newGroup": "New group",
  "telegram.posts.noChannels": "No Telegram channels with publishing access",
  "telegram.posts.slotChannelUnavailable":
    "Posts can't be created in the channel this time was chosen for. Pick another channel.",
  "telegram.posts.hypotheses": "Content hypotheses",
  "telegram.posts.hypotheses.subtitle":
    "Track theories and compare their post performance.",
  "telegram.posts.hypotheses.new": "New hypothesis",
  "telegram.posts.hypotheses.edit": "Edit hypothesis",
  "telegram.posts.hypotheses.icon": "Emoji",
  "telegram.posts.hypotheses.name": "Name",
  "telegram.posts.hypotheses.description": "Description",
  "telegram.posts.hypotheses.status": "Status",
  "telegram.posts.hypotheses.save": "Save hypothesis",
  "telegram.posts.hypotheses.delete": "Delete",
  "telegram.posts.hypotheses.empty": "No content hypotheses yet.",
  "telegram.posts.hypotheses.loading": "Loading hypotheses…",
  "telegram.posts.hypotheses.loadError": "Could not load hypotheses.",
  "telegram.posts.hypotheses.saveError": "Could not save hypothesis.",
  "telegram.posts.hypotheses.deleteError": "Could not delete hypothesis.",
  "telegram.posts.hypotheses.posts": "{count} linked posts",
  "telegram.posts.hypotheses.views": "Avg. views: {value}",
  "telegram.posts.hypotheses.reactions": "Reactions: {value}%",
  "telegram.posts.hypotheses.comments": "Comments: {value}%",
  "telegram.posts.hypotheses.forwards": "Forwards: {value}%",
  "telegram.posts.hypotheses.subscriberDelta": "Observed subscribers: {value}",
  "telegram.posts.hypotheses.select": "Hypotheses tested by this post",
  "telegram.posts.hypotheses.selectPlaceholder": "Select hypotheses",
  "telegram.posts.hypotheses.assign": "Save hypotheses",
  "telegram.posts.hypotheses.assigned": "Post hypotheses saved",
  "telegram.posts.hypotheses.selectPosts": "Posts assigned to this hypothesis",
  "telegram.posts.hypotheses.selectPostsPlaceholder": "Select posts",
  "telegram.posts.hypotheses.loadingPosts": "Loading posts…",
  "telegram.posts.hypotheses.postsLoadError": "Could not load posts.",
  "telegram.posts.hypotheses.linkedPosts": "Linked posts",
  "telegram.posts.hypotheses.publishedPosts": "Published",
  "telegram.posts.hypotheses.averageViews": "Average views",
  "telegram.posts.hypotheses.reactionRate": "Reaction rate",
  "telegram.posts.hypotheses.commentRate": "Comment rate",
  "telegram.posts.hypotheses.forwardRate": "Forward rate",
  "telegram.posts.hypotheses.subscriberDeltaLabel": "Subscriber change",
  "telegram.posts.hypotheses.actionsNamed": "Actions for {name}",
  "telegram.posts.hypotheses.archive": "Archive",
  "telegram.posts.hypotheses.restore": "Restore",
  "telegram.posts.editor.hypothesis": "Hypothesis",
  "telegram.posts.editor.group": "Group",
  "telegram.posts.groups.usedInPosts": "Used in posts",
  "telegram.posts.groups.usedCount": "Used in {count} posts",
  "telegram.posts.groups.notUsed": "This post is not used in other posts yet",
  "telegram.posts.hypotheses.status.ACTIVE": "Active",
  "telegram.posts.hypotheses.status.SUCCESSFUL": "Successful",
  "telegram.posts.hypotheses.status.FAILED": "Failed",
  "telegram.posts.hypotheses.status.ARCHIVED": "Archived",
  "telegram.posts.schedules.chooseSlot": "Publication slot",
  "telegram.posts.schedules.loadingOccurrences": "Loading available slots…",
  "telegram.posts.schedules.occurrencesError":
    "Could not load publication slots",
  "telegram.posts.schedules.selectOccurrence": "Select a scheduled slot",
  "telegram.posts.schedules.available": "Available",
  "telegram.posts.schedules.occupied": "Already scheduled or published",
  "telegram.posts.schedules.past": "Past slot",
  "telegram.posts.schedules.noSlotsForDate": "No assigned slots on this date.",
  "telegram.posts.schedules.time": "Publication time",
  "telegram.posts.schedules.timeHint": "Choose any future time, or select a slot below to fill it automatically.",
  "telegram.posts.schedules.optional": "Optional",
  "telegram.posts.schedules.optionalHint": "Optional — can be skipped on some days",
  "telegram.posts.channelViews": "Channel posts",
  "telegram.posts.schedules.customTime": "Custom publication time",
  "telegram.posts.schedules.customTimeHint":
    "Use this only when none of the channel slots fits.",
  "telegram.posts.schedules.slotRequired":
    "Select a publication slot before scheduling.",
  "telegram.posts.schedules.kind.CONTENT": "Regular publication",
  "telegram.posts.schedules.kind.AD": "Advertising / mutual promotion",
  "telegramPosts.systemGroup.createdInTelegram": "Created in Telegram",
  "telegramPosts.systemGroup.advertise": "Advertise",
  "telegramPosts.systemGroup.systemBotPosts": "System Bot posts",
  "telegramPosts.systemGroup.mutualPromotion": "Mutual promotion",
  "telegramPosts.status.draft": "Draft",
  "telegramPosts.status.publishing": "Publishing",
  "telegramPosts.status.scheduled": "Scheduled",
  "telegramPosts.status.published": "Published",
  "telegramPosts.status.failed": "Failed",
  "telegram.posts.status.synced": "Synced",
  "telegram.posts.remoteStatus.unknown": "Telegram status unknown",
  "telegram.posts.remoteStatus.uncertainPublication":
    "The send result is unknown. Check with Telegram before deleting this post.",
  "telegram.posts.remoteStatus.missing": "Missing in Telegram",
  "telegram.posts.remoteStatus.broken": "Telegram link broken",
  "telegram.posts.remoteStatus.autoDeleted":
    "Published, then automatically deleted",
  "telegram.posts.search": "Search title, text, group or member",
  "telegram.posts.total": "{count} total",
  "telegram.posts.created": "created {date}",
  "telegram.posts.bulk.waiting": "Waiting for the server…",
  "telegram.posts.bulk.completed":
    "Completed: {success} successful, {failed} failed, {skipped} skipped.",
  "telegram.posts.bulk.published": "Post published.",
  "telegram.posts.bulk.scheduled": "Post scheduled.",
  "telegram.posts.bulk.moved": "Post moved.",
  "telegram.posts.bulk.convertedToDraft": "Post converted to a draft.",
  "telegram.posts.bulk.deleted": "Post deleted.",
  "telegram.posts.bulk.skipped": "Post skipped.",
  "telegram.posts.bulk.failed": "The operation failed for this post.",
  "telegram.posts.count.posts": "Posts: {count}",
  "telegram.posts.support.addPosts": "Add posts",
  "telegram.posts.support.planPreview": "Plan preview",
  "telegram.posts.support.selectedPosts": "Selected posts",
  "telegram.posts.support.availableTimes": "Available times",
  "telegram.posts.support.openTimes": "Open times",
  "telegram.posts.support.openNewTab": "Open post in a new tab",
  "telegram.posts.support.importJsonPlan": "Import JSON plan",
  "telegram.posts.support.plannerDownloaded":
    "GPT planner instruction downloaded.",
  "telegram.posts.support.plannerDownloadError":
    "Could not download GPT planner instruction.",
  "telegram.posts.support.loadingDeletion": "Loading deletion preview",
  "telegram.posts.support.deletionPromptCopied": "Deletion prompt copied.",
  "telegram.posts.support.deletionPromptCopyError":
    "Could not copy deletion prompt.",
  "telegram.posts.support.channelImport": "Channel import",
  "telegram.posts.support.excludeDeletion": "Exclude from deletion",
  "telegram.posts.support.noPostsSelected": "No posts selected.",
  "telegram.posts.support.noGroupsSelected": "No groups selected.",
  "telegram.posts.support.contextDownloaded": "Context downloaded.",
  "telegram.posts.support.context": "Context",
  "telegram.posts.support.downloadingContext": "Downloading context",
  "telegram.posts.support.downloadTxt": "Download selected as TXT",
  "telegram.posts.support.downloadPostsTxt": "Download selected posts as TXT",
  "telegram.posts.support.history": "Post history",
  "telegram.posts.support.historyError": "Could not load history.",
  "telegram.posts.support.synced": "Synced from Telegram",
  "telegram.posts.support.loadingGroups": "Loading post groups",
  "telegram.posts.support.fileReadError": "Could not read this file.",
  "telegram.posts.support.importGroups": "Import groups",
  "telegram.posts.support.promptCopied": "Prompt copied.",
  "telegram.posts.support.returnDrafts":
    "Return selected scheduled posts to drafts",
  "telegram.posts.support.rescheduleAll": "Reschedule all scheduled posts",
  "telegram.posts.support.rescheduling": "Rescheduling…",
  "telegram.posts.support.rescheduleConfirm":
    "Check Telegram, cancel the old schedules of ordinary posts in {channel}, and create new schedules through the priority publishing account at the same times. Overdue unpublished posts return to drafts. Advertising, mutual promotion and published messages remain unchanged.",
  "telegram.posts.support.rescheduleResult":
    "Rescheduled: {rescheduled}; already published: {published}; local schedules preserved: {preserved}; already scheduled in Telegram: {nativePreserved}; returned to drafts: {drafts}; needs attention: {failed}.",
  "telegram.posts.support.rescheduleError":
    "Could not reschedule channel posts. No unconfirmed Telegram schedules were removed.",
  "telegram.posts.support.rescheduleProgress":
    "Checked posts: {completed} of {total}",
  "telegram.posts.support.telegramConnectionActive":
    "The server is processing the request; waiting for the current operation to finish…",
  "telegram.posts.support.loadingLocalSchedule":
    "Counting scheduled posts for this channel…",
  "telegram.posts.support.loadingTelegramSchedule":
    "Loading Telegram's scheduled queue…",
  "telegram.posts.support.alreadyPublished": "Already published in Telegram",
  "telegram.posts.support.localSchedulePreserved":
    "Local schedule preserved without changes",
  "telegram.posts.support.nativeSchedulePreserved":
    "Already scheduled in Telegram; left unchanged",
  "telegram.posts.support.reconcilingTelegram":
    "Checking the channel against Telegram…",
  "telegram.posts.support.removingOldSchedule":
    "Removing the previous Telegram schedule…",
  "telegram.posts.support.schedulingAgain": "Scheduling this post again…",
  "telegram.posts.support.returningToDraft":
    "Returning overdue post to drafts…",
  "telegram.posts.support.rescheduled": "Scheduled again",
  "telegram.posts.support.returnedToDraft": "Returned to drafts",
  "telegram.posts.support.reschedulePostFailed": "Could not process this post",
  "telegram.posts.support.returnDraftsDescription":
    "Clears local schedules and cancels confirmed Telegram schedules for the selected ordinary posts.",
  "telegram.posts.support.noPostsAvailable": "No posts available to add.",
  "telegram.posts.support.addSelected": "Add selected",
  "telegram.posts.support.postsAdded": "Posts added to the group",
  "telegram.posts.support.planNotScheduled":
    "Nothing is scheduled until you confirm the complete plan.",
  "telegram.posts.support.scheduleChanges":
    "Already scheduled · time changes from {from} to {to}",
  "telegram.posts.support.scheduleUnchanged":
    "Already scheduled · time remains {time}",
  "telegram.posts.support.scheduleNew": "Will be scheduled for {time}",
  "telegram.posts.support.postsCount": "Posts: {count}",
  "telegram.posts.support.rerollDay": "Reroll day",
  "telegram.posts.support.openNamed": "Open {title} in a new tab",
  "telegram.posts.support.removeNamed": "Remove {title} from plan",
  "telegram.posts.support.noMatchingDrafts":
    "No matching posts were found for the available times.",
  "telegram.posts.support.scheduleAll": "Schedule all {count} posts",
  "telegram.posts.support.planUploadHint":
    "Upload or paste draft or scheduled postId with scheduledAt, or date and time.",
  "telegram.posts.support.planInstructionHint":
    "The GPT instruction includes drafts, current scheduled bookings, stable channel times, publishing blockers, and recent history.",
  "telegram.posts.support.preparingInstruction": "Preparing instruction…",
  "telegram.posts.support.downloadInstruction": "Download GPT instruction",
  "telegram.posts.support.downloadingContextLabel": "Downloading Context…",
  "telegram.posts.support.historyDescription":
    "See who changed the post and what they did. Restorable copies are kept for 7 days.",
  "telegram.posts.support.loadingHistory": "Loading history…",
  "telegram.posts.support.restore": "Restore",
  "telegram.posts.support.noBackups":
    "No activity has been recorded for this post yet.",
  "telegram.posts.history.systemActor": "System",
  "telegram.posts.history.activity.created": "{name} created the post",
  "telegram.posts.history.activity.updated": "{name} updated the post",
  "telegram.posts.history.activity.published": "{name} published the post",
  "telegram.posts.history.activity.scheduled": "{name} scheduled the post",
  "telegram.posts.history.activity.linkChanged":
    "{name} changed the Telegram link",
  "telegram.posts.history.activity.restored": "{name} restored the post",
  "telegram.posts.history.activity.deleted": "{name} deleted the post",
  "telegram.posts.history.activity.returnedToDraft":
    "{name} returned the post to drafts",
  "telegram.posts.history.activity.moved": "{name} moved the post",
  "telegram.posts.history.activity.synchronized":
    "{name} synchronized the post with Telegram",
  "telegram.posts.history.activity.changed": "{name} changed the post",
  "telegram.posts.support.readOnlyDescription":
    "“{title}” is a read-only Telegram post. Its content and engagement update from channel analytics and cannot be edited, scheduled, moved, reordered, or deleted here.",
  "telegram.posts.support.openOriginal": "Open original post in Telegram",
  "telegram.posts.support.returning": "Returning…",
  "telegram.posts.support.resetResult":
    "Deleted {deleted} scheduled Telegram messages and returned {returned} posts to drafts.",
  "telegram.posts.support.resetIssuesTitle": "Posts requiring attention",
  "telegram.posts.support.resetLinkedDependants":
    "Scheduled posts link to this post: {posts}",
  "telegram.posts.support.resetDependantsCheckFailed":
    "Could not check scheduled dependants.",
  "telegram.posts.support.resetNotEligible":
    "Not an eligible ordinary schedule",
  "telegram.posts.support.resetEmpty":
    "No scheduled Telegram messages or system posts were found.",
  "telegram.posts.support.resetError":
    "Could not return scheduled posts to drafts",
  "telegram.posts.search.label": "Search posts",
  "telegram.posts.search.placeholder": "Search title, text, group or member",
  "telegram.posts.icon.addEmoji": "Add emoji",
  "telegram.posts.icon.addIcon": "Add icon",
  "telegram.posts.time.pickIcon": "Pick icon",
  "telegram.posts.time.title": "Title",
  "telegram.posts.time.optionalLabel": "Optional label",
  "telegram.posts.time.time": "Time",
  "telegram.posts.time.remove": "Remove publishing time",
  "telegram.posts.time.menu": "Time posts",
  "telegram.posts.time.manageTitle": "Publishing times",
  "telegram.posts.time.description":
    "Saved times can be selected when scheduling a post or filling the calendar.",
  "telegram.posts.time.empty":
    "No publishing times yet. Add your first reusable slot.",
  "telegram.posts.time.add": "Add time",
  "telegram.posts.time.addNew": "Add new time",
  "telegram.posts.time.addTitle": "Add publishing time",
  "telegram.posts.time.addAccessible": "Add a new publishing time",
  "telegram.posts.time.save": "Save times",
  "telegram.posts.time.saved": "Publishing times saved.",
  "telegram.posts.time.added": "Publishing time added.",
  "telegram.posts.time.saveError": "Could not save publishing times.",
  "telegram.posts.time.addError": "Could not add publishing time.",
  "telegram.posts.channels.all": "All channels",
  "telegram.posts.channels.selected": "{count} selected",
  "telegram.posts.channels.emptyMeansAll":
    "Empty means visible in every channel",
  "telegram.posts.channels.selectAll": "Select all",
  "telegram.posts.links.repairTitle":
    "Linked posts will be repaired before publication",
  "telegram.posts.links.blockedTitle": "Publishing is blocked by linked posts",
  "telegram.posts.links.readyTitle": "Internal linked posts are ready",
  "telegram.posts.links.repairDescription":
    "You can schedule this series now. Links stay non-clickable until each earlier post is published and verified:",
  "telegram.posts.links.blockedDescription":
    "Publish these posts or attach their Telegram links first:",
  "telegram.posts.links.readyDescription":
    "All linked posts are already ready for publishing.",
  "telegram.posts.links.pending": "Pending verification",
  "telegram.posts.links.blocking": "Blocking",
  "telegram.posts.links.ready": "Ready",
  "telegram.posts.links.broken": "link broken",
  "telegram.posts.links.missingNamed": "Missing post {id}",
  "telegram.posts.links.jumpHint": "Click to jump to this link in the text.",
  "telegram.posts.links.newTabHint": "Cmd/Ctrl-click opens it in a new tab.",
  "telegram.posts.history.beforeEdit": "Before edit",
  "telegram.posts.history.beforePublish": "Before publish",
  "telegram.posts.history.beforeSchedule": "Before schedule",
  "telegram.posts.history.beforeManualLink": "Before manual link",
  "telegram.posts.history.beforeSyncMissing":
    "Before sync: missing in Telegram",
  "telegram.posts.history.beforeSyncBroken":
    "Before sync: broken Telegram post",
  "telegram.posts.history.beforeSyncPublished": "Before sync: published early",
  "telegram.posts.history.beforeSyncUpdate": "Before sync update",
  "telegram.posts.history.beforeRestore": "Before restore",
  "telegram.posts.history.beforeDelete": "Before delete",
  "telegram.posts.history.change": "Change",
  "telegram.posts.history.createdAt": "Backup created {date}",
  "telegram.posts.telegramLink.notFound": "Telegram post was not found",
  "telegram.posts.telegramLink.idMismatch": "Telegram ID mismatch",
  "telegram.posts.telegramLink.notVerified":
    "Telegram ID has not been verified",
  "telegram.posts.telegramLink.verifiedDescription":
    "This link matches the published post found in Telegram.",
  "telegram.posts.telegramLink.mismatchDescription":
    "This Telegram link was set manually and does not match the post found in Telegram. The manual link was preserved.",
  "telegram.posts.telegramLink.missingDescription":
    "Telegram could not find a published message matching this managed post. The saved link was preserved.",
  "telegram.posts.telegramLink.manualDescription":
    "This manual Telegram link has not been verified yet.",
  "telegram.posts.telegramLink.unverifiedDescription":
    "Telegram has not verified a published identity for this post yet.",
  "telegram.posts.telegramLink.scheduledSystem": "Scheduled via Nexeloq",
  "telegram.posts.telegramLink.scheduledTelegram": "Scheduled in Telegram",
  "telegram.posts.telegramLink.systemScheduleDescription":
    "Telegram System will publish this post at the scheduled time. It is not currently in Telegram Scheduled Messages.",
  "telegram.posts.telegramLink.scheduleDescription":
    "Telegram link will be available after publication and verification.",
  "telegram.posts.telegramLink.saved":
    "Telegram post link saved. Verify it against Telegram to confirm the ID.",
  "telegram.posts.telegramLink.removed":
    "Telegram post link removed. Post returned to draft.",
  "telegram.posts.telegramLink.saveError": "Could not save Telegram post link.",
  "telegram.posts.telegramLink.verified": "Telegram post ID verified.",
  "telegram.posts.telegramLink.verifyError":
    "Could not verify the Telegram post ID.",
  "telegram.posts.telegramLink.open": "Open in Telegram",
  "telegram.posts.telegramLink.autoDeleted": "Published · auto-deleted",
  "telegram.posts.telegramLink.autoDeletedDescription":
    "This advertising post was published successfully and then automatically deleted after its placement period ended.",
  "telegram.posts.telegramLink.viewSchedule": "View scheduled Telegram status",
  "telegram.posts.telegramLink.setOrVerify": "Set or verify Telegram link",
  "telegram.posts.telegramLink.deliveryTitle": "Scheduled delivery status",
  "telegram.posts.telegramLink.scheduleTitle": "Scheduled Telegram status",
  "telegram.posts.telegramLink.linkTitle": "Telegram post link",
  "telegram.posts.telegramLink.setTitle": "Set Telegram link",
  "telegram.posts.telegramLink.scheduleError":
    "Telegram could not confirm this scheduled post. A scheduled ID is not a public post link; refresh or reconcile the channel before publication.",
  "telegram.posts.telegramLink.pasteHint":
    "Paste a published Telegram post URL. Manual links are preserved when verification finds a mismatch or cannot find the post.",
  "telegram.posts.telegramLink.saveBeforeCheck":
    "Save this link before checking its Telegram ID.",
  "telegram.posts.telegramLink.checking": "Checking…",
  "telegram.posts.telegramLink.check": "Check Telegram ID",
  "telegram.posts.telegramLink.checkQueue": "Check Telegram queue",
  "telegram.posts.telegramLink.queueChecked":
    "Telegram checked: nothing is waiting for this post. It can be scheduled again.",
  "telegram.posts.telegramLink.save": "Save link",
  "telegram.posts.telegramLink.remove": "Remove link",
} as const satisfies TranslationCatalog;

export default messages;
