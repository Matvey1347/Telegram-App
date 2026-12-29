"use client";

import { useI18n } from "@/providers/i18n-provider";
import { IconNameField } from "@/components/ui/v2/icon-name-field";
import * as Slider from "@radix-ui/react-slider";
import { plannerFormatResolvedIcon } from "./telegram-post-workspace-model";

/** The emoji and the name of a planner format; `compact` is the smaller row inside a format card. */
export function PlannerFormatNameField({ icon, name, disabled, compact, onIcon, onName }: {
  icon?: string | null;
  name: string;
  disabled?: boolean;
  compact?: boolean;
  onIcon: (icon: string) => void;
  onName: (name: string) => void;
}) {
  const { t } = useI18n();
  const label = t("telegram.posts.calendar.formatName");
  return (
    <div className="min-w-0 flex-1">
      <IconNameField
        label={label}
        picker={{
          compact: true, iconOnly: true, allowImages: false, disabled,
          icon: plannerFormatResolvedIcon(icon),
          onChange: () => undefined,
          onEmojiChange: (emoji) => onIcon(emoji ?? ""),
          buttonLabel: t("telegram.posts.icon.addEmoji"),
          className: compact ? "h-8 w-8" : "h-9 w-9",
          iconClassName: compact ? "!h-4 !w-4 !bg-transparent" : "!h-5 !w-5 !bg-transparent",
        }}
        input={{
          "aria-label": label, value: name, disabled, placeholder: label,
          onChange: (event) => onName(event.target.value),
          className: compact ? "h-9 min-w-0 flex-1" : undefined,
        }}
        classic={(picker, input) => <div className="flex items-center gap-2">{picker}{input}</div>}
      />
    </div>
  );
}

export function PlannerFormatWeightSlider({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  const percent = Math.max(0, Math.min(100, value));
  return (
    <Slider.Root
      value={[percent]}
      min={0}
      max={100}
      step={1}
      disabled={disabled}
      onValueChange={([nextValue]) => onChange(nextValue ?? 0)}
      className="relative flex h-8 w-full touch-none select-none items-center data-[disabled]:cursor-not-allowed data-[disabled]:opacity-60"
      aria-label={label}
    >
      <Slider.Track className="relative h-2 grow overflow-hidden rounded-full bg-neutral-800">
        <Slider.Range className="absolute h-full rounded-full bg-blue-500" />
      </Slider.Track>
      <Slider.Thumb
        className="block h-4 w-4 rounded-full border-2 border-white bg-blue-500 shadow-sm shadow-black/50 outline-none ring-blue-500/30 transition focus-visible:ring-4"
        aria-label={label}
      />
    </Slider.Root>
  );
}
