"use client";

import { Check } from "lucide-react";
import type { TelegramChannelMessageTemplateLayout } from "./telegram-channel-message-template-format";
import { MessageTemplateTitleLinkStyle } from "./message-template-title-link-style";
import {
  useMessageTemplateText,
  type MessageTemplateTextKey,
} from "./use-message-template-text";
import { useUiText } from "@/i18n/ui-text";

const options: Array<{
  id: keyof TelegramChannelMessageTemplateLayout;
  label: MessageTemplateTextKey;
  description: string;
  disabled?: (value: TelegramChannelMessageTemplateLayout) => boolean;
}> = [
  {
    id: "showEmoji",
    label: "messageTemplates.layout.emoji",
    description: "Show the channel emoji before its name.",
  },
  {
    id: "showTgStat",
    label: "messageTemplates.layout.tgStat",
    description: "Show TgStat only for channels where it is configured.",
  },
  {
    id: "showDescription",
    label: "messageTemplates.layout.description",
    description: "Show the description configured in Appearance.",
  },
];

export function TelegramChannelMessageTemplateLayoutOptions({
  value,
  onChange,
}: {
  value: TelegramChannelMessageTemplateLayout;
  onChange: (value: TelegramChannelMessageTemplateLayout) => void;
}) {
  const tx = useUiText();
  const { say } = useMessageTemplateText();
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {options.map((option) => {
        const disabled = option.disabled?.(value) ?? false;
        const selected = value[option.id] && !disabled;
        return (
          <button
            key={option.id}
            type="button"
            role="switch"
            aria-checked={selected}
            disabled={disabled}
            onClick={() => onChange({ ...value, [option.id]: !selected })}
            className={`flex min-h-16 items-start gap-3 rounded-lg border p-3 text-left transition disabled:cursor-not-allowed disabled:opacity-40 ${
              selected
                ? "border-blue-500/70 bg-blue-500/10"
                : "border-neutral-800 bg-neutral-950/50 hover:border-neutral-700"
            }`}
          >
            <span
              className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border ${
                selected
                  ? "border-blue-500 bg-blue-600 text-white"
                  : "border-neutral-600 text-transparent"
              }`}
            >
              <Check size={13} strokeWidth={3} aria-hidden="true" />
            </span>
            <span>
              <span className="block text-sm font-medium text-white">
                {say(option.label)}
              </span>
              <span className="mt-0.5 block text-xs leading-4 text-neutral-400">
                {tx(option.description)}
              </span>
            </span>
          </button>
        );
      })}
      <section
        className="rounded-lg border border-neutral-800 bg-neutral-950/50 p-3 sm:col-span-2"
        aria-labelledby="channel-title-link-label"
      >
        <h4
          id="channel-title-link-label"
          className="text-sm font-medium text-white"
        >
          {say("messageTemplates.layout.titleLink")}
        </h4>
        <p className="mt-0.5 text-xs text-neutral-400">
          {tx("Embed the link in the title or show the title and URL separately.")}
        </p>
        <MessageTemplateTitleLinkStyle value={value} onChange={onChange} />
      </section>
    </div>
  );
}
