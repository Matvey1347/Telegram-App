"use client";

import { useMessageTemplateText } from "./use-message-template-text";

export type TelegramChannelMessageTemplateEditorSection =
  | "text"
  | "details"
  | "channel"
  | "views"
  | "prices";

const sections = ["text", "details", "channel", "views", "prices"] as const;

export function TelegramChannelMessageTemplateEditorTabs({
  value,
  onChange,
}: {
  value: TelegramChannelMessageTemplateEditorSection;
  onChange: (value: TelegramChannelMessageTemplateEditorSection) => void;
}) {
  const { say } = useMessageTemplateText();
  return (
    <div
      className="overflow-x-auto rounded-lg border border-neutral-800 bg-neutral-950/50 p-1 [scrollbar-width:thin]"
      role="tablist"
      aria-label={say("messageTemplates.tabs.label")}
    >
      <div className="flex min-w-max gap-1">
        {sections.map((section) => (
          <button
            key={section}
            type="button"
            role="tab"
            aria-selected={value === section}
            onClick={() => onChange(section)}
            className={`rounded-md px-3 py-2 text-sm transition ${
              value === section
                ? "bg-blue-600 text-white"
                : "text-neutral-400 hover:bg-neutral-800 hover:text-white"
            }`}
          >
            {say(`messageTemplates.tabs.${section}`)}
          </button>
        ))}
      </div>
    </div>
  );
}
