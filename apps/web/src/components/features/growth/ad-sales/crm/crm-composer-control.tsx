import { Sparkles } from "lucide-react";
import { useUiText } from "@/i18n/ui-text";

/* Colours come from telegram-chat-colors.module.css, because the glass bar follows the chat theme
   and not the page. The fallbacks serve the editor in a dialog, outside the chat. */
const hover = "hover:bg-[color:var(--chat-icon-hover,var(--color-neutral-800))]";
export const composerIcon = `text-[color:var(--chat-icon,var(--color-neutral-300))] ${hover}`;
/** IconPicker sets its own text colour, so this one has to win. */
export const composerPickerIcon = `!text-[color:var(--chat-icon,var(--color-neutral-300))] ${hover}`;
export const composerButton = "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400 disabled:opacity-40";

export function CrmAiEditorButton({ disabled, onClick }: { disabled?: boolean; onClick: () => void }) {
  const tx = useUiText();
  return <button type="button" aria-label={tx("AI editor")} title={tx("AI editor")} className={`order-none ${composerButton} text-[color:var(--chat-source,var(--color-blue-300))] ${hover}`} disabled={disabled} onClick={onClick}><Sparkles size={18} aria-hidden /></button>;
}
