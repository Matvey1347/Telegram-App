"use client";

import { Check, Link2, TextCursorInput } from "lucide-react";
import type { TelegramChannelMessageTemplateLayout } from "./telegram-channel-message-template-format";
import { useMessageTemplateText } from "./use-message-template-text";

/** Whether the channel title is the link itself or stands next to it. */
export function MessageTemplateTitleLinkStyle({
  value,
  onChange,
}: {
  value: TelegramChannelMessageTemplateLayout;
  onChange: (value: TelegramChannelMessageTemplateLayout) => void;
}) {
  const { say } = useMessageTemplateText();
  return (
    <div
      className="mt-3 grid gap-2 sm:grid-cols-2"
      role="radiogroup"
      aria-label={say("messageTemplates.layout.titleLinkStyle")}
    >
      {[
        {
          mode: "EMBEDDED" as const,
          label: say("messageTemplates.layout.embedded"),
          description: say("messageTemplates.layout.embeddedExample"),
          Icon: Link2,
        },
        {
          mode: "SEPARATE" as const,
          label: say("messageTemplates.layout.separate"),
          description: say("messageTemplates.layout.separateExample"),
          Icon: TextCursorInput,
        },
      ].map(({ mode, label, description, Icon }) => {
        const selected = value.titleLinkMode === mode;
        return (
          <button
            key={mode}
            type="button"
            role="radio"
            aria-label={label}
            aria-checked={selected}
            onClick={() => onChange({ ...value, titleLinkMode: mode })}
            className={`flex min-h-16 items-center gap-3 rounded-lg border p-3 text-left transition ${
              selected
                ? "border-blue-500/70 bg-blue-500/10 text-white"
                : "border-neutral-800 bg-neutral-900 text-neutral-300 hover:border-neutral-700"
            }`}
          >
            <span
              className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md ${
                selected
                  ? "bg-blue-500/20 text-blue-300"
                  : "bg-neutral-800 text-neutral-400"
              }`}
            >
              <Icon size={17} aria-hidden="true" />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-medium">{label}</span>
              <span className="mt-0.5 block truncate text-xs text-neutral-400">
                {description}
              </span>
            </span>
            {selected ? (
              <Check
                className="ml-auto shrink-0 text-blue-300"
                size={16}
                aria-hidden="true"
              />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
