"use client";

import { useRef, useState, type CSSProperties, type PointerEvent } from "react";

export type AiPostingWatermarkPreviewSettings = {
  enabled: boolean;
  size: number;
  opacity: number;
  /** Liquid Glass badge (default) or the flat white ring. */
  glass?: boolean;
  /** How the avatar sits in the glass (auto, badge, light, glass); rendered by the server. */
  look?: string;
  legacySize?: number;
  x: number;
  y: number;
  onPositionChange: (x: number, y: number) => void;
};

const percent = (value: number) => Math.round(Math.max(0, Math.min(100, value)) * 10) / 10;

export function AiPostingWatermarkPreview({
  imageUrl,
  avatarUrl,
  settings,
  legacy,
  renderedUrl,
  rendering,
}: {
  imageUrl: string;
  avatarUrl?: string | null;
  legacy?: boolean;
  /** The photo with the real watermark rendered by the API, exactly as Telegram shows it. */
  renderedUrl?: string | null;
  rendering?: boolean;
  settings: AiPostingWatermarkPreviewSettings;
}) {
  const area = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  // With a real render the badge is part of the picture; the button is then only an invisible handle (visible while dragged).
  const handleOnly = Boolean(renderedUrl);
  const grab = useRef({ x: 0, y: 0 });
  const move = (event: PointerEvent<HTMLButtonElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId) || !area.current) return;
    const bounds = area.current.getBoundingClientRect();
    const size = event.currentTarget.getBoundingClientRect();
    settings.onPositionChange(
      percent((event.clientX - bounds.left - grab.current.x) * 100 / Math.max(1, bounds.width - size.width)),
      percent((event.clientY - bounds.top - grab.current.y) * 100 / Math.max(1, bounds.height - size.height)),
    );
  };

  const legacyPatch = legacy && settings.legacySize ? settings.legacySize + 8 : 0;

  return (
    <div className="relative w-full">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={renderedUrl || imageUrl} alt="" className="block w-full" />
      {rendering && renderedUrl && settings.enabled && (
        <span className="pointer-events-none absolute left-2 top-2 rounded-full bg-black/55 px-2 py-0.5 text-[10px] text-white/90">Обновляю знак…</span>
      )}
      {legacyPatch > 0 && !renderedUrl && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden [container-type:size]">
          {/* Approximate the covered area using the adjacent part of this same photo. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageUrl}
            alt=""
            aria-hidden="true"
            className="absolute inset-0 size-full"
            style={{
              clipPath: `inset(calc(100% - ${legacyPatch * 2}cqmin) 0 ${legacyPatch}cqmin calc(100% - ${legacyPatch}cqmin))`,
              maskImage: `linear-gradient(to right, transparent calc(100% - ${legacyPatch}cqmin), black calc(100% - ${legacyPatch - 2}cqmin)), linear-gradient(to bottom, transparent calc(100% - ${legacyPatch * 2}cqmin), black calc(100% - ${legacyPatch * 2 - 2}cqmin))`,
              maskComposite: "intersect",
              transform: `translateY(${legacyPatch}cqmin)`,
            }}
          />
        </div>
      )}
      {settings.enabled && avatarUrl && (
        <div ref={area} className="pointer-events-none absolute inset-[2%] [container-type:size]">
          <button
            type="button"
            aria-label="Переместить водяной знак"
            className={`pointer-events-auto absolute aspect-square touch-none cursor-grab rounded-full active:cursor-grabbing ${handleOnly ? (dragging ? "border-2 border-dashed border-white/90 bg-white/10" : "border-0 bg-transparent") : settings.glass === false ? "border-2 border-white" : "border border-white/80 bg-gradient-to-br from-white/30 via-white/5 to-white/20 shadow-[inset_0_1px_1px_rgba(255,255,255,0.95),inset_0_-1px_2px_rgba(255,255,255,0.5),0_6px_16px_rgba(0,0,0,0.3)]"}`}
            style={{
              "--watermark-size": `${settings.size}cqmin`,
              width: "var(--watermark-size)",
              left: `calc((100% - ${settings.size}cqmin) * ${settings.x / 100})`,
              top: `calc((100% - ${settings.size}cqmin) * ${settings.y / 100})`,
              padding: handleOnly || settings.glass === false ? undefined : "calc(var(--watermark-size) * 0.07)",
              opacity: handleOnly ? 1 : settings.opacity / 100,
            } as CSSProperties}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              const bounds = event.currentTarget.getBoundingClientRect();
              grab.current = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
              event.currentTarget.setPointerCapture(event.pointerId);
              setDragging(true);
            }}
            onPointerMove={move}
            onPointerUp={() => setDragging(false)}
            onPointerCancel={() => setDragging(false)}
            onKeyDown={(event) => {
              const offset = { ArrowLeft: [-2, 0], ArrowRight: [2, 0], ArrowUp: [0, -2], ArrowDown: [0, 2] }[event.key];
              if (!offset) return;
              event.preventDefault();
              settings.onPositionChange(percent(settings.x + offset[0]), percent(settings.y + offset[1]));
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {!handleOnly && <img src={avatarUrl} alt="" draggable={false} className="size-full rounded-full object-cover" />}
            {handleOnly || settings.glass === false ? null : (
              // The glass lies over the picture: a shaded inner edge, as in the rendered badge (no highlight arc).
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-[7%] rounded-full shadow-[inset_0_0_6px_rgba(0,0,0,0.35)]"
              />
            )}
          </button>
        </div>
      )}
    </div>
  );
}
