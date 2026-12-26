"use client";

import { useRef } from "react";
import { Smile } from "lucide-react";
import { IconPicker } from "@/components/icons/icon-picker";
import { Input } from "@/components/ui/primitives";
import { useLinkText } from "./crm-client-link-text";

const MAX = 160;

/** A name with the shared emoji picker beside it; an emoji goes where the cursor was. */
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
    <div className="flex items-center gap-2">
      <Input ref={input} value={value} maxLength={MAX} aria-label={label} onChange={(event) => onChange(event.target.value)} />
      <IconPicker bare iconOnly allowImages={false} removeLabel={null} buttonLabel={t("crmClients.links.emoji")} triggerContent={<Smile size={18} aria-hidden="true" />}
        className="h-10 w-10 shrink-0 rounded-full hover:bg-neutral-800"
        onEmojiChange={(emoji) => { if (emoji) insert(emoji); }}
        onChange={(_, icon) => { if (icon?.type === "unicode") insert(icon.value); }} />
    </div>
  );
}
