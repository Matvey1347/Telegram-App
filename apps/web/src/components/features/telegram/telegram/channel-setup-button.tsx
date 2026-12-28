import { Check } from "lucide-react";

/** How far the channel is set up: a green check at 100 %, a ring with the number before that. */
export function ChannelSetupButton({ percent, label, className = "h-8 w-8", onClick }: {
  percent: number;
  label: string;
  className?: string;
  /** Left out: only shows the progress. */
  onClick?: () => void;
}) {
  const ring = percent === 100 ? (
    <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-400">
      <Check size={11} strokeWidth={3} aria-hidden="true" />
    </span>
  ) : (
    <span
      className="inline-flex h-7 w-7 items-center justify-center rounded-full"
      style={{
        background: `conic-gradient(var(--nx-chart-blue, rgb(59 130 246)) ${percent}%, var(--nx-chart-track, rgb(64 64 64)) ${percent}% 100%)`,
      }}
    >
      <span className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-full bg-neutral-900 text-[9px] font-semibold leading-none text-neutral-200">
        {percent}
      </span>
    </span>
  );
  const frame = `inline-flex ${className} shrink-0 items-center justify-center rounded-full`;
  const tone = percent === 100 ? "text-emerald-950" : "";
  if (!onClick) return <span role="img" aria-label={label} title={label} className={`${frame} ${tone}`}>{ring}</span>;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={`${frame} ${tone} transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
        percent === 100 ? "hover:bg-emerald-400/10" : "hover:bg-neutral-800"
      }`}
    >
      {ring}
    </button>
  );
}
