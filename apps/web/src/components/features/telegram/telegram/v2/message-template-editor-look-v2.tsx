import {
  displayEmoji,
  type MessageTemplateEditorLook,
} from "../message-template-editor-look";
import { useMessageTemplateText } from "../use-message-template-text";
import { MessageTemplateLayoutOptionsV2 } from "./message-template-layout-options-v2";
import { ViewsEmojiV2 } from "./views-emoji-v2";

/** The template editor of the new design: only the syntax hint is left. */
export function useMessageTemplateEditorLookV2(): MessageTemplateEditorLook {
  const { say } = useMessageTemplateText();
  return {
    // "Эмодзи" is wider than the 40px button, so the column follows the label.
    nameRowClassName: "sm:grid-cols-[auto_minmax(0,1fr)]",
    beforePlaceholder: say("messageTemplates.text.beforePlaceholder"),
    beforeHint: say("messageTemplates.text.totalHint", {
      total: "{{total_subscribers}}",
    }),
    afterPlaceholder: say("messageTemplates.text.afterPlaceholder"),
    afterHint: null,
    blankLineHint: null,
    includeHeadingClassName: "mb-3",
    includeHint: null,
    LayoutOptions: MessageTemplateLayoutOptionsV2,
    ownLinksHint: null,
    totalViewsHint: null,
    viewsRowClassName: "grid grid-cols-[auto_minmax(0,1fr)] items-end gap-3",
    viewsSign: (value) => (
      <ViewsEmojiV2 value={value || "👁"} shown={displayEmoji(value)} />
    ),
    formatsHint: null,
    targetTotalHint: () => null,
  };
}
