"use client";

import {
  Archive,
  CalendarDays,
  CircleCheck,
  Link2,
  Megaphone,
} from "lucide-react";

import { SegmentedControl } from "@/components/ui/v2/primitives";
import { useBotAdsText, type BotAdsTextKey } from "./use-bot-ads-text";

const sections = [
  { id: "promos", label: "botAds.promos", icon: Megaphone },
  { id: "placements", label: "botAds.placements", icon: CalendarDays },
  { id: "links", label: "botAds.links", icon: Link2 },
] as const;

const statuses = [
  { id: "active", label: "botAds.active", icon: CircleCheck },
  { id: "archive", label: "botAds.archive", icon: Archive },
] as const;

export type BotAdsTab = (typeof sections)[number]["id"];
export type BotAdPromoTab = (typeof statuses)[number]["id"];

export function BotAdsTabs(props: {
  value: BotAdsTab;
  onChange: (value: BotAdsTab) => void;
}) {
  return <TabStrip {...props} options={sections} label="botAds.sections" tabs />;
}

export function BotAdPromoTabs(props: {
  value: BotAdPromoTab;
  onChange: (value: BotAdPromoTab) => void;
}) {
  return <TabStrip {...props} options={statuses} label="botAds.promoStatus" />;
}

function TabStrip<T extends string>({
  options,
  value,
  onChange,
  label,
  tabs,
}: {
  options: readonly { id: T; label: BotAdsTextKey; icon: typeof Link2 }[];
  value: T;
  onChange: (value: T) => void;
  label: BotAdsTextKey;
  tabs?: boolean;
}) {
  const { say, v2 } = useBotAdsText();
  if (v2)
    return (
      <SegmentedControl
        tabs={tabs}
        ariaLabel={say(label)}
        value={value}
        onChange={onChange}
        options={options.map(({ id, label }) => ({ value: id, label: say(label) }))}
      />
    );
  return (
    <div
      role="tablist"
      aria-label={say(label)}
      className="inline-flex max-w-full overflow-x-auto rounded-lg border border-neutral-700 bg-neutral-900 p-1"
    >
      {options.map(({ id, label, icon: Icon }, index) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={value === id}
          tabIndex={value === id ? 0 : -1}
          className={`inline-flex shrink-0 items-center gap-2 rounded-md px-3 py-2 text-sm transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400 sm:px-4 ${value === id ? "bg-blue-600 text-white" : "text-neutral-300 hover:bg-neutral-800"}`}
          onClick={() => onChange(id)}
          onKeyDown={(event) => {
            const next = {
              ArrowLeft: (index + options.length - 1) % options.length,
              ArrowRight: (index + 1) % options.length,
              Home: 0,
              End: options.length - 1,
            }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            onChange(options[next].id);
            (
              event.currentTarget.parentElement?.children[next] as
                | HTMLButtonElement
                | undefined
            )?.focus();
          }}
        >
          <Icon size={16} aria-hidden="true" /> {say(label)}
        </button>
      ))}
    </div>
  );
}
