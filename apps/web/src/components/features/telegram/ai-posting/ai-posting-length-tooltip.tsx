import { Info } from "lucide-react";
import { Tooltip } from "@/components/ui/primitives";
import { useUiText } from "@/i18n/ui-text";

export function AiPostingLengthTooltip() {
  const tx = useUiText();
  return (
    <Tooltip
      content={
        <span className="block max-w-xs">
          {tx("On: AI chooses a short, medium or long text by how complex the topic is. Lengths do not follow a fixed order. Off: AI keeps to a medium length and writes more only when the topic needs it.")}
        </span>
      }
    >
      <span
        tabIndex={0}
        role="button"
        aria-label={tx("What automatic length means")}
        className="inline-flex h-9 w-9 shrink-0 cursor-help items-center justify-center rounded-md text-neutral-400 hover:bg-neutral-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        <Info size={16} />
      </span>
    </Tooltip>
  );
}
