"use client";

import { useRef } from "react";
import { Smile } from "lucide-react";
import { IconNameField } from "@/components/ui/v2/icon-name-field";
import { useLinkText } from "./crm-client-link-text";

const MAX = 160;

/** A name with the shared square emoji button before it; an emoji goes where the cursor was. */
export function EmojiNameInput({ value, label, onChange }: { value: string; label: string; onChange: (value: string) => void }) {
  const { t } = useLinkText();
  const input = useRef<HTMLInputElement>(null);
  const insert = (emoji: string) => {
    const from = input.current?.selectionStart ?? value.length;
    const to = input.current?.selectionEnd ?? from;
    const next = value.slice(0, from) + emoji + value.slice(to);
    if (next.length <= MAX) onChange(next);
  };
  return (
    <IconNameField label={label}
      picker={{
        allowImages: false, removeLabel: null, buttonLabel: t("crmClients.links.emoji"),
        triggerContent: <Smile size={18} aria-hidden="true" />,
        onEmojiChange: (emoji) => { if (emoji) insert(emoji); },
        onChange: (_, icon) => { if (icon?.type === "unicode") insert(icon.value); },
      }}
      input={{ ref: input, value, maxLength: MAX, "aria-label": label, onChange: (event) => onChange(event.target.value) }}
    />
  );
}
