"use client";

import type { ComponentProps } from "react";
import { Bot, Send } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import { Button as V2Button } from "@/components/ui/v2/primitives";
import { TelegramPostDraftEditor } from "@/components/features/telegram/telegram/telegram-post-draft-editor";
import { LocalizedWindowText } from "@/components/features/telegram/telegram/use-window-text";
import { TelegramPostPreview } from "@/components/features/telegram/telegram/telegram-post-preview";
import { useAppearance } from "@/providers/appearance-provider";

type BotActionProps = Pick<ComponentProps<typeof Button>,
  "children" | "className" | "disabled" | "loading" | "onClick" | "title"
> & {
  action: "import" | "send";
  design?: "classic" | "v2";
};

export function PostBotAction({
  action, design, children, className, disabled, loading, onClick, title,
}: BotActionProps) {
  const ActionButton = design === "v2" ? V2Button : Button;
  const Icon = action === "import" ? Bot : Send;
  return (
    <ActionButton
      type="button"
      variant="secondary"
      className={className}
      disabled={disabled}
      loading={loading}
      onClick={onClick}
      title={title}
    >
      {!loading && <Icon aria-hidden size={design === "v2" ? 18 : 15} />}
      {children}
    </ActionButton>
  );
}

type EditEntry = Omit<ComponentProps<typeof TelegramPostDraftEditor>, "titleField">;
type PreviewProps = ComponentProps<typeof TelegramPostPreview>;
type PreviewEntry = Pick<PreviewProps, "channelTitle" | "channelPhotoUrl" | "compact"> & {
  draft: Pick<PreviewProps, "text" | "plainText" | "formattedHtml" | "imageUrls" | "mediaItems" | "buttonRows">;
};
type PostEntryProps =
  | ({ mode: "edit" } & EditEntry)
  | ({ mode: "preview" } & PreviewEntry)
  | ({ mode: "import" } & Omit<BotActionProps, "action">);

/** Post UI only. The caller owns draft changes, bot sessions, and navigation. */
export function PromotionPostEntry(props: PostEntryProps) {
  const v2 = useAppearance().appearance.design === "v2";
  if (props.mode === "import") {
    return <PostBotAction {...props} action="import" />;
  }
  if (props.mode === "edit") {
    return (
      <LocalizedWindowText.Provider value={v2}>
        <TelegramPostDraftEditor {...props} titleField="hidden" />
      </LocalizedWindowText.Provider>
    );
  }
  const { draft, channelTitle, channelPhotoUrl, compact = true } = props;
  return (
    <TelegramPostPreview
      compact={compact}
      channelTitle={channelTitle}
      channelPhotoUrl={channelPhotoUrl}
      text={draft.text}
      plainText={draft.plainText}
      formattedHtml={draft.formattedHtml}
      imageUrls={draft.imageUrls}
      mediaItems={draft.mediaItems}
      buttonRows={draft.buttonRows}
    />
  );
}
