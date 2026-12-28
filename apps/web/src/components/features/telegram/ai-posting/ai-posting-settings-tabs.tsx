import { ArrowLeftRight, CalendarClock, Film, PenLine, Sparkles } from "lucide-react";
import { useAppearance } from "@/providers/appearance-provider";
import { useI18n } from "@/providers/i18n-provider";
import { useUiText } from "@/i18n/ui-text";

export type AiPostingSettingsTab =
  | "idea"
  | "writing"
  | "images"
  | "autopilot"
  | "transfer";

const options = [
  { value: "autopilot", icon: CalendarClock },
  { value: "idea", label: "Channel idea", icon: Sparkles },
  { value: "writing", label: "How to write", icon: PenLine },
  { value: "images", label: "Media", icon: Film },
  { value: "transfer", icon: ArrowLeftRight },
] as const;

export function AiPostingSettingsTabs({
  value,
  onChange,
  hrefForTab,
}: {
  value: AiPostingSettingsTab;
  onChange: (tab: AiPostingSettingsTab) => void;
  hrefForTab?: (tab: AiPostingSettingsTab) => string;
}) {
  const tx = useUiText();
  const { t } = useI18n();
  const v2 = useAppearance().appearance.design === "v2";
  return (
    <div
      role="group"
      aria-label={tx("AI Posting sections")}
      className={`flex w-fit min-w-0 max-w-full flex-wrap gap-1 @min-[54rem]:flex-nowrap @min-[54rem]:overflow-x-auto rounded-md border border-neutral-700 bg-neutral-950 p-1 ${v2 ? "@min-[54rem]:ml-auto" : ""}`}
    >
      {options.filter(({ value: tab }) => !(v2 && tab === "transfer")).map(({ value: tab, icon: Icon, ...option }) => (
        <a
          key={tab}
          href={hrefForTab?.(tab) ?? `?aiPostingTab=${tab}`}
          aria-current={value === tab ? "page" : undefined}
          onClick={(event) => {
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            onChange(tab);
          }}
          className={`inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded px-2 text-[11px] font-medium transition ${
            value === tab
              ? "bg-blue-600 text-white"
              : "text-neutral-400 hover:bg-neutral-800 hover:text-white"
          }`}
        >
          <Icon size={13} aria-hidden="true" />
          <span>{"label" in option ? tx(option.label) : t(tab === "autopilot" ? "telegram.posts.aiPostingAutopilot.tab" : "telegram.posts.aiPostingTransfer.tab")}</span>
        </a>
      ))}
    </div>
  );
}
