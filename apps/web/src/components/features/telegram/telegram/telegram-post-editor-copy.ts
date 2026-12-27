import type dealCardEn from "@/i18n/locales/en/deal-card";
import type { TranslationValues } from "@/i18n/types";

/** Field names of `TelegramPostDraftEditor` in the caller's language. */
export const postEditorCopy = (t: (key: keyof typeof dealCardEn, values?: TranslationValues) => string) => ({
  title: t("dealCard.post.titleField"),
  text: t("dealCard.post.textField"),
  media: {
    label: t("dealCard.post.media"),
    dropAreaLabel: t("dealCard.post.mediaArea"),
    dropPrompt: t("dealCard.post.mediaDrop"),
    browseLabel: t("dealCard.post.mediaBrowse"),
    sizeHint: t("dealCard.post.mediaSize"),
    removeLabel: t("dealCard.post.mediaRemove"),
    uploadingLabel: t("dealCard.post.mediaUploading"),
    urlPlaceholder: t("dealCard.post.mediaUrl"),
    addLabel: t("dealCard.post.mediaAdd"),
    limitHint: (count: number) => t("dealCard.post.mediaLimit", { count }),
  },
});
