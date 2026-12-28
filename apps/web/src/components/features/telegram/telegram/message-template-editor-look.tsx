import { useUiText } from "@/i18n/ui-text";
import { withCurrency } from "@/lib/features/finance/currency-label";
import type { ComponentType, ReactNode } from "react";
import type { TelegramChannelMessageTemplateLayout } from "./telegram-channel-message-template-format";
import { TelegramChannelMessageTemplateLayoutOptions } from "./telegram-channel-message-template-layout-options";

/** The parts of the template editor that each design draws its own way. */
export type MessageTemplateEditorLook = {
  nameRowClassName: string;
  beforePlaceholder: string;
  beforeHint: ReactNode;
  afterPlaceholder: string;
  afterHint: ReactNode;
  blankLineHint: ReactNode;
  includeHeadingClassName: string;
  includeHint: ReactNode;
  LayoutOptions: ComponentType<{
    value: TelegramChannelMessageTemplateLayout;
    onChange: (value: TelegramChannelMessageTemplateLayout) => void;
  }>;
  ownLinksHint: ReactNode;
  totalViewsHint: ReactNode;
  viewsRowClassName: string;
  /** The stored views sign: a plain emoji, a custom emoji token or nothing. */
  viewsSign: (value: string) => ReactNode;
  formatsHint: ReactNode;
  targetTotalHint: (total: string, currency: string) => ReactNode;
};

/** A custom emoji token shows its plain fallback. */
export const displayEmoji = (value: string) =>
  value.match(/^!\[([^\]\n]*)\]\(tg:\/\/emoji\?id=\d+\)$/)?.[1] || value;

export function useClassicMessageTemplateEditorLook(): MessageTemplateEditorLook {
  const tx = useUiText();
  return {
    nameRowClassName: "sm:grid-cols-[40px_minmax(0,1fr)]",
    beforePlaceholder: tx("Optional opening text for the whole message. Use {{total_subscribers}} for the rounded channel total."),
    beforeHint: tx("{{total_subscribers}} is the total number of readers across all selected channels, rounded down to hundreds. This text touches the channel list by default; add line breaks here when you want space before the first channel."),
    afterPlaceholder: tx("Optional closing text for the whole message"),
    afterHint: (
      <p className="mt-1.5 text-xs text-neutral-400">
        {tx("Add line breaks here when you want space after the list or package offer.")}
      </p>
    ),
    blankLineHint: (
      <span className="block text-xs text-neutral-400">
        {tx("Turn this off to render channel entries without an extra gap.")}
      </span>
    ),
    includeHeadingClassName: "",
    includeHint: (
      <p className="mb-3 mt-0.5 text-xs text-neutral-400">
        {tx("Build every channel heading with switches instead of template code.")}
      </p>
    ),
    LayoutOptions: TelegramChannelMessageTemplateLayoutOptions,
    ownLinksHint: (
      <span className="block text-xs text-neutral-400">
        {tx("By default, templates use each channel’s public invite link.")}
      </span>
    ),
    totalViewsHint: (
      <span className="block text-xs text-neutral-400">
        {tx("Show estimated totals for each selected format below the channel list.")}
      </span>
    ),
    viewsRowClassName: "grid gap-3 sm:grid-cols-2",
    viewsSign: (value) => displayEmoji(value || "👁"),
    formatsHint: (
      <p className="mt-0.5 text-xs text-neutral-400">
        {tx("Select formats to show their estimated views independently from prices.")}
      </p>
    ),
    targetTotalHint: (total, currency) => (
      <p className="mt-1 text-xs text-neutral-400">
        {tx("Prices are proportionally adjusted in the preview; actual total: {total}.", {
          total: withCurrency(total || tx("channel prices"), currency || "UAH"),
        })}
      </p>
    ),
  };
}
