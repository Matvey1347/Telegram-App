import type { TranslationCatalog } from "@/i18n/types";

const messages = {
  "telegram.posts.nativeReschedule.PENDING": "Reschedule accepted",
  "telegram.posts.nativeReschedule.RUNNING": "Rescheduling in Telegram",
  "telegram.posts.nativeReschedule.SUCCESS": "Reschedule confirmed",
  "telegram.posts.nativeReschedule.FAILED": "Reschedule could not be completed",
  "telegram.posts.nativeReschedule.UNKNOWN": "Telegram confirmation required",
  "telegram.posts.nativeReschedule.CANCELLED": "Reschedule cancelled",
  "telegram.posts.nativeReschedule.loading": "Checking previous reschedules…",
  "telegram.posts.nativeReschedule.checkRequired": "Check the saved operation before trying again.",
  "telegram.posts.nativeReschedule.refresh": "Check status",
  "telegram.posts.nativeReschedule.cancel": "Cancel pending reschedule",
  "telegram.posts.title": "Telegram posts",
  "telegram.posts.subtitle":
    "Create drafts, publish now, or schedule directly in Telegram",
  "telegram.posts.tabs.posts": "Posts",
  "telegram.posts.tabs.groups": "Groups",
  "telegram.posts.tabs.editor": "Editor",
  "telegram.posts.tabs.calendar": "Calendar",
  "telegram.posts.channelActions": "Channel actions",
  "telegram.posts.newPost": "New post",
  "telegram.posts.newGroup": "New group",
  "telegram.posts.noChannels": "No Telegram channels with publishing access",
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
  "telegram.posts.error.generic":
    "Could not complete this Telegram posts action.",
  "telegramPosts.errors.channelNotFound":
    "This Telegram channel no longer exists.",
  "telegramPosts.errors.postNotFound": "This post no longer exists.",
  "telegramPosts.errors.groupNotFound": "This post group no longer exists.",
  "telegramPosts.errors.titleRequired": "Internal title is required.",
  "telegramPosts.errors.assignedMemberRequired": "Assign a workspace member.",
  "telegramPosts.errors.contentRequired":
    "Add Telegram text or at least one image.",
  "telegramPosts.errors.invalidSchedule":
    "Enter a valid publication date and time.",
  "telegramPosts.errors.scheduleInPast":
    "Publication time must be in the future.",
  "telegramPosts.errors.publicationSlotInvalid":
    "The publication slot is unavailable or does not match the selected time.",
  "telegramPosts.errors.publicationSlotOccupied":
    "This publication slot is already used by another post.",
  "telegramPosts.errors.invalidTimezone": "The selected timezone is invalid.",
  "telegramPosts.errors.alreadyInTargetChannel":
    "This post is already in the selected channel.",
  "telegramPosts.errors.groupAlreadyInTargetChannel":
    "This group is already in the selected channel.",
  "telegramPosts.errors.publishFailed": "Telegram could not publish this post.",
  "telegramPosts.errors.imageUnavailable":
    "The image could not be downloaded. Check the image link or upload it again, then retry.",
  "telegramPosts.errors.importRowInvalid":
    "An import row contains invalid data.",
  "telegramPosts.errors.notEditable": "This post cannot be edited.",
  "telegramPosts.errors.notScheduled": "This post is not scheduled.",
  "telegramPosts.errors.batchLimitExceeded":
    "Too many posts were selected for one operation.",
  "telegramPosts.errors.imagesNotEditable":
    "Images cannot be changed after sending or scheduling.",
  "telegramPosts.errors.mediaNotReplaceable":
    "Telegram media cannot be replaced for this post.",
  "telegramPosts.errors.publishSourceUnavailable":
    "Connect an account or bot with posting access to this channel.",
  "telegramPosts.errors.telegramReferenceMissing":
    "The Telegram message reference is missing.",
  "telegramPosts.errors.plannerRangeInvalid":
    "The planner date range is invalid.",
  "telegramPosts.errors.plannerNoAssignments":
    "The planner did not create any assignments.",
  "telegramPosts.errors.plannerFormatNotFound":
    "The planner format no longer exists.",
  "telegramPosts.errors.plannerSlotNotFound":
    "The planner slot no longer exists.",
  "telegramPosts.errors.calendarRangeInvalid":
    "Select a valid calendar date range.",
  "telegramPosts.errors.calendarRangeTooLarge":
    "The selected calendar range is too large.",
  "telegramPosts.errors.manualLinkBlocked":
    "A Telegram link cannot be attached to this post.",
  "telegramPosts.errors.linkInvalid": "Enter a valid Telegram post link.",
  "telegramPosts.errors.linkChannelMismatch":
    "This Telegram link belongs to another channel.",
  "telegramPosts.errors.mediaUrlInvalid": "An image URL is invalid.",
  "telegramPosts.errors.mediaEmpty": "An image is empty.",
  "telegramPosts.errors.mediaTooLarge": "An image is too large.",
  "telegramPosts.errors.mediaInvalid": "Telegram could not process an image.",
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
  "telegram.posts.support.returnDrafts": "Return selected scheduled posts to drafts",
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
  "telegram.posts.telegramLink.save": "Save link",
  "telegram.posts.telegramLink.remove": "Remove link",
  "telegram.posts.batch.addViaBot": "Mass Publications",
  "telegram.posts.batch.modalTitle": "Mass Publications",
  "telegram.posts.batch.startBotImport": "Send posts via bot",
  "telegram.posts.batch.sendPostViaBot": "Send post via bot",
  "telegram.posts.batch.sendPostsViaBot": "Send posts via bot",
  "telegram.posts.batch.writeManually": "Write manually",
  "telegram.posts.batch.createNew": "Create new",
  "telegram.posts.batch.audience": "Publish to",
  "telegram.posts.batch.createError": "Could not create a publication batch.",
  "telegram.posts.batch.preparingBot": "Preparing bot…",
  "telegram.posts.batch.waitingForBot": "Waiting for posts…",
  "telegram.posts.batch.checkAgain": "Check again",
  "telegram.posts.batch.connectBot": "Connect System Bot",
  "telegram.posts.batch.connectBotHint":
    "Connect the workspace System Bot before importing posts.",
  "telegram.posts.batch.imported":
    "The imported posts are saved as a draft batch.",
  "telegram.posts.batch.importReadError":
    "Could not read the imported posts from System Bot.",
  "telegram.posts.batch.importStartError":
    "Could not start the System Bot import.",
  "telegram.posts.batch.recentBatches": "Recent batches",
  "telegram.posts.batch.createdBatches": "Created mass publications",
  "telegram.posts.batch.savedDrafts": "Saved drafts",
  "telegram.posts.batch.savedDraftsHint":
    "Continue, delete, or start with a clean form.",
  "telegram.posts.batch.noSavedDrafts": "No saved drafts yet.",
  "telegram.posts.batch.noCreatedBatches":
    "No dispatched mass publications yet.",
  "telegram.posts.batch.editDraft": "Edit draft",
  "telegram.posts.batch.editDraftNamed": "Edit draft {title}",
  "telegram.posts.batch.deleteDraft": "Delete draft",
  "telegram.posts.batch.deleteDraftNamed": "Delete draft {title}",
  "telegram.posts.batch.deleteDraftDescription":
    "This saved mass-publication draft will be permanently deleted.",
  "telegram.posts.batch.deleteDraftError":
    "Could not delete the mass-publication draft.",
  "telegram.posts.batch.backToList": "Back to mass publications",
  "telegram.posts.batch.autosavedDrafts": "Autosaved drafts",
  "telegram.posts.batch.untitledDraft": "Unfinished mass publication",
  "telegram.posts.batch.refreshBatches": "Refresh batches",
  "telegram.posts.batch.noBatches": "No publication batches yet.",
  "telegram.posts.batch.listError": "Could not load recent batches.",
  "telegram.posts.batch.detailError": "Could not load this batch.",
  "telegram.posts.batch.listMeta": "{posts} posts · {channels} channels",
  "telegram.posts.batch.batchTitle": "Batch title",
  "telegram.posts.batch.channels": "Publishing channels",
  "telegram.posts.batch.noChannelsSelected": "No channels selected",
  "telegram.posts.batch.formatForAll": "Format for all",
  "telegram.posts.batch.mixedFormat": "Mixed / default",
  "telegram.posts.batch.format": "Format",
  "telegram.posts.batch.permanent": "Keep permanently",
  "telegram.posts.batch.postNumber": "Post {number}",
  "telegram.posts.batch.addPost": "Add another post",
  "telegram.posts.batch.deletePost": "Delete {title}",
  "telegram.posts.batch.publications": "Publications",
  "telegram.posts.batch.preview": "Preview",
  "telegram.posts.batch.previewChannel": "Telegram channel",
  "telegram.posts.batch.icon": "Icon",
  "telegram.posts.batch.postTitle": "Post title",
  "telegram.posts.batch.telegramText": "Telegram text",
  "telegram.posts.batch.action": "Publishing action",
  "telegram.posts.batch.publishNow": "Publish now",
  "telegram.posts.batch.schedule": "Schedule",
  "telegram.posts.batch.date": "Publication date",
  "telegram.posts.batch.time": "Publication time",
  "telegram.posts.batch.channelOverrides": "Channel overrides ({count})",
  "telegram.posts.batch.inheritAction": "Use post action",
  "telegram.posts.batch.clearOverride": "Clear channel override",
  "telegram.posts.batch.toggleChannelSchedule": "Toggle schedule for {channel}",
  "telegram.posts.batch.overrideDate": "Override date for {channel}",
  "telegram.posts.batch.overrideTime": "Override time for {channel}",
  "telegram.posts.batch.saving": "Saving…",
  "telegram.posts.batch.saveAndDispatch": "Save and dispatch",
  "telegram.posts.batch.dispatching": "Dispatching…",
  "telegram.posts.batch.saveError": "Could not save this batch.",
  "telegram.posts.batch.scopeRequired": "Waiting for the current account and workspace.",
  "telegram.posts.batch.dispatchPersistenceError": "Could not save the retry identity in this browser. Nothing was dispatched; enable local storage and retry this same draft.",
  "telegram.posts.batch.dispatchUnconfirmed": "Dispatch was not confirmed. Check the saved receipt or retry this same draft; do not create another batch.",
  "telegram.posts.batch.checkAdmission": "Check saved receipt",
  "telegram.posts.batch.receiptHistory": "Dispatch receipts",
  "telegram.posts.batch.receiptHistoryError": "Could not load dispatch receipts.",
  "telegram.posts.batch.receiptNotFound": "No receipt for this command yet. You can retry this same draft.",
  "telegram.posts.batch.noReceipts": "No accepted dispatch commands yet.",
  "telegram.posts.batch.receiptAccepted": "Accepted: {count} deliveries queued",
  "telegram.posts.batch.openAcceptedBatch": "Open accepted batch",
  "telegram.posts.batch.dispatchError": "Could not dispatch this batch.",
  "telegram.posts.batch.readOnlyAfterDispatch":
    "This batch has been dispatched. Its delivery state is read-only.",
  "telegram.posts.batch.validation.title": "Enter a batch title.",
  "telegram.posts.batch.validation.channels": "Select at least one channel.",
  "telegram.posts.batch.validation.postTitle": "Every post needs a title.",
  "telegram.posts.batch.validation.schedule":
    "Add a valid date and time to every scheduled post and override.",
  "telegram.posts.batch.deliveries": "Delivery status",
  "telegram.posts.batch.manualRefreshHint":
    "Statuses update only when you refresh; no background polling is used.",
  "telegram.posts.batch.refreshDeliveries": "Refresh deliveries",
  "telegram.posts.batch.deliveriesError": "Could not load deliveries.",
  "telegram.posts.batch.noDeliveries": "No deliveries have been created yet.",
  "telegram.posts.batch.deliveryStatus":
    "Delivery: {status} · Telegram: {remote}",
  "telegram.posts.batch.deletesIn": "Deletes {time}",
  "telegram.posts.batch.deletionDue": "Deletion is due",
  "telegram.posts.batch.deleted": "Deleted",
  "telegram.posts.batch.openTelegram": "Open in Telegram",
} as const satisfies TranslationCatalog;

export default messages;
