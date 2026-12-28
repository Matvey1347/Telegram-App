"use client";

import { Check } from "lucide-react";
import type { TelegramChannelMessageTemplateLayout } from "../telegram-channel-message-template-format";
import { MessageTemplateTitleLinkStyle } from "../message-template-title-link-style";
import {
  useMessageTemplateText,
  type MessageTemplateTextKey,
} from "../use-message-template-text";

const options: Array<{
  id: keyof TelegramChannelMessageTemplateLayout;
  label: MessageTemplateTextKey;
  disabled?: (value: TelegramChannelMessageTemplateLayout) => boolean;
}> = [
  {
    id: "showEmoji",
    label: "messageTemplates.layout.emoji",
  },
  {
    id: "showTgStat",
    label: "messageTemplates.layout.tgStat",
  },
  {
    id: "showDescription",
    label: "messageTemplates.layout.description",
  },
];

/** What a channel entry shows: one row of switches, without hints. */
export function MessageTemplateLayoutOptionsV2({
  value,
  onChange,
}: {
  value: TelegramChannelMessageTemplateLayout;
  onChange: (value: TelegramChannelMessageTemplateLayout) => void;
}) {
  const { say } = useMessageTemplateText();
  return (
    <div className="grid gap-2 sm:grid-cols-3">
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
            className={`flex items-center gap-3 rounded-lg border p-3 text-left transition disabled:cursor-not-allowed disabled:opacity-40 ${
              selected
                ? "border-blue-500/70 bg-blue-500/10"
                : "border-neutral-800 bg-neutral-950/50 hover:border-neutral-700"
            }`}
          >
            <span
              className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border ${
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
            </span>
          </button>
        );
      })}
      <section
        className="rounded-lg border border-neutral-800 bg-neutral-950/50 p-3 sm:col-span-3"
        aria-labelledby="channel-title-link-label"
      >
        <h4
          id="channel-title-link-label"
          className="text-sm font-medium text-white"
        >
          {say("messageTemplates.layout.titleLink")}
        </h4>
        <MessageTemplateTitleLinkStyle value={value} onChange={onChange} />
      </section>
    </div>
  );
}
