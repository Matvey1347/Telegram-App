import type { TranslationCatalog } from "@/i18n/types";

const messages = {
  "telegram.posts.editor.title": "Internal title",
  "telegram.posts.editor.text": "Telegram text",
  "telegram.posts.editor.write": "Write your Telegram post…",
  "telegram.posts.editor.saveDraft": "Save as draft",
  "telegram.posts.editor.publishNow": "Publish now",
  "telegram.posts.editor.history": "Post history",
  "telegram.posts.editor.noGroup": "No group",
  "telegram.posts.editor.member": "Member",
  "telegram.posts.editor.publishingMode": "Publishing mode",
  "telegram.posts.editor.publishDate": "Publish date",
  "telegram.posts.editor.selectDate": "Select date",
  "telegram.posts.editor.publishTime": "Publish time",
  "telegram.posts.editor.openHistory": "Open post history",
  "telegram.posts.editor.posts": "Posts",
  "telegram.posts.editor.aiOnly": "AI only",
  "telegram.posts.editor.aiGenerated": "Created with AI",
  "telegram.posts.editor.moveToChannel": "Move to another channel",
  "telegram.posts.editor.selectAll": "Select every post in this channel",
  "telegram.posts.editor.selectAllInTab": "Select every post in this tab",
  "telegram.posts.editor.deleteSelected": "Delete selected posts",
  "telegram.posts.editor.deletePost": "Delete post",
  "telegram.posts.editor.restoreBackup": "Restore backup",
  "telegram.posts.editor.saving": "Saving…",
  "telegram.posts.editor.movePost": "Move post",
  "telegram.posts.editor.targetChannel": "Target channel",
  "telegram.posts.editor.moveDescription":
    "Drafts remain drafts. Scheduled posts are recreated at the same time. Published posts become drafts; old Telegram messages remain.",
  "telegram.posts.editor.moving": "Moving post…",
  "telegram.posts.editor.publishDependenciesFirst":
    "Publish the linked posts and sync them with Telegram first.",
  "telegram.posts.editor.number": "number {number}",
  "telegram.posts.editor.restoreWarning":
    "Restoring will immediately replace the current editor content of this post with the backup version and move the post to draft.",
  "telegram.posts.editor.restoreConfirmTitle":
    "To confirm, type the current post title exactly:",
  "telegram.posts.editor.sidebarOrderSaved": "New sidebar order saved.",
  "telegram.posts.editor.returnedToDraft":
    "\u201c{title}\u201d returned to draft.",
  "telegram.posts.editor.deletePosts": "Delete posts",
  "telegram.posts.editor.deleting": "Deleting selected posts…",
  "telegram.posts.editor.deleteResult":
    "{deleted} deleted, {failed} failed, {skipped} skipped.",
  "telegram.posts.editor.invalidPublishTime":
    "Publish time must be in HH:MM format.",
  "telegram.posts.editor.postOrderSaved": "New post order saved.",
  "telegram.posts.editor.readOnlyDelete":
    "Synced Telegram posts are read-only and cannot be deleted.",
  "telegram.posts.editor.showLinks": "Show posts that link to this post",
  "telegram.posts.editor.validation.busy":
    "Saving or publishing is already in progress.",
  "telegram.posts.editor.validation.readOnly":
    "Synced Telegram posts are read-only.",
  "telegram.posts.editor.validation.saving": "This post is being saved.",
  "telegram.posts.editor.validation.icon":
    "Wait until the selected icon is ready.",
  "telegram.posts.editor.validation.images":
    "Wait until image upload finishes.",
  "telegram.posts.editor.validation.title": "Internal title is required.",
  "telegram.posts.editor.validation.content":
    "Add Telegram text or at least one image before publishing.",
  "telegram.posts.editor.validation.schedule":
    "Publish date and time are required.",
  "telegram.posts.editor.validation.time":
    "Enter publish time in HH:MM format.",
  "telegram.posts.editor.publishedPost": "Published post",
  "telegram.posts.editor.editPost": "Edit post",
  "telegram.posts.editor.returning": "Returning…",
  "telegram.posts.editor.returnDraft": "Return to draft",
  "telegram.posts.editor.recoverMissing": "Check and restore via bot",
  "telegram.posts.editor.recoverMissingDone": "The post will be published by the bot at its scheduled time.",
  "telegram.posts.editor.recoverMissingError": "Could not confirm that the Telegram schedule is missing. Refresh the post and check Telegram.",
  "telegram.posts.editor.publish": "Publish",
  "telegram.posts.editor.updateText": "Update Telegram text",
  "telegram.posts.editor.saveDraftAction": "Save draft",
  "telegram.posts.editor.updateScheduled": "Update scheduled post",
  "telegram.posts.editor.schedulePost": "Schedule post",
  "telegram.posts.editor.drafts": "Drafts",
  "telegram.posts.editor.scheduled": "Scheduled",
  "telegram.posts.editor.published": "Published",
  "telegram.posts.editor.clear": "Clear",
  "telegram.posts.editor.selectAllAction": "Select all",
  "telegram.posts.editor.clearAll": "Clear all",
  "telegram.posts.editor.clearTab": "Clear this tab",
  "telegram.posts.editor.removeAfter": "Remove after publication",
  "telegram.posts.editor.removeAfterHint": "The post will be deleted from Telegram after publication.",
  "telegram.posts.editor.noAutoDelete": "No auto-delete",
  "telegram.posts.editor.all": "All",
  "telegram.posts.editor.allInThisTab": "All in this tab",
  "telegram.posts.editor.syncedCannotDelete":
    "Synced Telegram posts cannot be deleted",
  "telegram.posts.editor.deleteSelectedAction": "Delete selected",
  "telegram.posts.editor.noSearchResults": "No posts match this search",
  "telegram.posts.editor.deleteScheduledDescription":
    "This will cancel the scheduled message in Telegram and delete it from this system.",
  "telegram.posts.editor.deleteDescription":
    "This deletes the record only from this system. Published Telegram messages remain untouched.",
  "telegram.posts.editor.deleteSelectedScheduledDescription":
    "This will cancel selected scheduled messages in Telegram and delete the selected records from this system. Published Telegram messages remain untouched.",
  "telegram.posts.editor.deleteSelectedDescription":
    "This deletes the selected records only from this system. Published Telegram messages remain untouched.",
  "telegram.posts.editor.restoring": "Restoring…",
  "telegram.posts.editor.restoreVersion": "Restore this version",
  "telegram.posts.editor.longText.imagesFirst":
    "Publish images first, then text as separate message",
  "telegram.posts.editor.longText.imagesFirstDescription":
    "Images have no caption; the complete text follows.",
  "telegram.posts.editor.longText.captionFirst":
    "Publish as image with short caption",
  "telegram.posts.editor.longText.captionFirstDescription":
    "Use the maximum caption, then send the remaining text.",
  "telegram.posts.editor.longText.readOnly":
    "Publishing choice used for this post. Text length: {count}.",
  "telegram.posts.editor.longText.choose":
    "Text with images must be 1024 characters or fewer to stay in one Telegram message. Current length: {count}. Choose how to publish the remaining text:",
  "telegram.posts.editor.longText.selected": "Selected when published",
  "telegram.posts.editor.schedule.system": "Schedule via Nexeloq",
  "telegram.posts.editor.schedule.telegram": "Schedule in Telegram",
  "telegram.posts.editor.schedule.systemResult":
    '"{title}" scheduled for automatic publishing by Telegram System. Inline buttons require system delivery, so the post will appear in Telegram at publication time, not in Telegram Scheduled Messages.',
  "telegram.posts.editor.schedule.telegramResult":
    '"{title}" scheduled in Telegram.',
  "telegram.posts.editor.publishMode.imagesThenText":
    "Published as images, then full text",
  "telegram.posts.editor.publishMode.captionThenText":
    "Published with a short caption, then remaining text",
  "telegram.posts.editor.publishMode.imageCaption":
    "Published as image with caption",
  "telegram.posts.editor.publishMode.textParts":
    "Published as multiple text messages",
  "telegram.posts.editor.publishMode.text": "Published as a text message",
  "telegram.posts.editor.botAccessConfirmed":
    "System bot access confirmed. You can now add inline buttons.",
  "telegram.posts.editor.botAccessError": "Could not verify system bot access.",
  "telegram.posts.editor.sendToBot": "Send to bot",
  "telegram.posts.editor.sendingToBot": "Sending to bot…",
  "telegram.posts.editor.sentToBot": "✓ Sent to bot",
  "telegram.posts.editor.sendToBotError":
    "Could not send the current post to the System Bot.",
  "telegram.posts.editor.restored":
    '"{title}" restored from backup and moved to draft.',
  "telegram.posts.editor.restoreError": "Could not restore post backup.",
  "telegram.posts.editor.returnDraftError": "Could not return post to draft.",
  "telegram.posts.editor.deleted": '"{title}" deleted.',
  "telegram.posts.editor.deletedCount": "{count} posts deleted.",
  "telegram.posts.editor.deleteResultShort":
    "{successful} deleted, {failed} failed.",
  "telegram.posts.editor.deleteError": "Could not delete posts.",
  "telegram.posts.editor.publishedAgain":
    '"{title}" published again with a fresh Telegram link.',
  "telegram.posts.editor.updatedTelegram": '"{title}" updated in Telegram.',
  "telegram.posts.editor.publishedNamed": '"{title}" published.',
  "telegram.posts.editor.savedNamed": '"{title}" saved.',
  "telegram.posts.editor.saveError": 'Could not save "{title}".',
  "telegram.posts.editor.savingNamed": "Saving “{title}”…",
  "telegram.posts.editor.loadingPost": "Loading post…",
  "telegram.posts.editor.publishedEditable":
    "Telegram text can still be updated after publishing",
  "telegram.posts.editor.photosReplaceable":
    "Replace existing photos only. Keep the same number of photos; video and GIF media cannot be changed after sending or scheduling.",
  "telegram.posts.editor.mediaNotReplaceable":
    "Only posts made entirely of photos can have their media replaced after sending or scheduling.",
  "telegram.posts.editor.longTextOnly":
    "Telegram text messages are limited to 4096 characters after formatting. Current length: {length}. This post will be published as {count} separate messages.",
  "telegram.posts.editor.selectNamed": "Select {title}",
  "telegram.posts.editor.unselectNamed": "Unselect {title}",
  "telegram.posts.editor.moveNamed": "Move {title}",
  "telegram.posts.editor.deleteNamed": "Delete {title}",
  "telegram.posts.editor.noStatusPosts": "No {status} posts",
  "telegram.posts.editor.selectedPosts": "{count} selected posts",
  "telegram.posts.editor.error.noPost": "No post selected.",
  "telegram.posts.editor.error.publishingSource":
    "Connect an active Telegram account or bot with posting permission for this channel before publishing.",
  "telegram.posts.editor.error.reorder": "Could not reorder posts.",
  "telegram.posts.editor.error.inlineButtonsPermission":
    "This post has inline buttons. Connect an active workspace bot and grant it posting permission for this channel before publishing.",
  "telegram.posts.editor.error.inlineButtonUrl":
    "Every inline button needs a label and a valid HTTP(S) or tg:// link.",
} as const satisfies TranslationCatalog;

export default messages;
