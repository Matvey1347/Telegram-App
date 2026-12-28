"use client";

import { DEFAULT_TELEGRAM_AI_POSTING_SEARCH_PERCENT, DEFAULT_TELEGRAM_AI_POSTING_IMAGE_URLS } from "@telegram-system/shared";

import {
  Button,
  Card,
  CustomSelect,
  FormField,
  IconButton,
  ToggleRow,
  Textarea,
} from "@/components/ui/primitives";
import { DecimalInput } from "@/components/ui/decimal-input";
import * as Slider from "@radix-ui/react-slider";
import { Blend, Images, WandSparkles } from "lucide-react";
import { AiPostingMediaPreferenceEditor } from "./ai-posting-media-preference-editor";
import type { AiPostingMediaPreference } from "./ai-posting-media-preferences";
import { useUiText } from "@/i18n/ui-text";

export function AiPostingImagesSection({
  channelId,
  mode,
  hybridSearchPercent = DEFAULT_TELEGRAM_AI_POSTING_SEARCH_PERCENT,
  onHybridSearchPercent,
  imageSearchSources,
  onImageSearchSources,
  preferences,
  avoidances,
  channelAvatarUrl,
  useChannelAvatarInMedia,
  watermarkSize = 12,
  watermarkOpacity = 100,
  watermarkX = 100,
  watermarkY = 100,
  watermarkGlass = true,
  onWatermarkGlass,
  watermarkLook = "auto",
  onWatermarkLook,
  onWatermarkPosition,
  onMode,
  onPreferences,
  onAvoidances,
  onUseChannelAvatarInMedia,
  onWatermarkSize,
  onWatermarkOpacity,
}: {
  channelId?: string;
  mode: string;
  hybridSearchPercent?: number;
  imageSearchSources?: string[];
  onImageSearchSources?: (value: string[]) => void;
  onHybridSearchPercent?: (value: number) => void;
  preferences: AiPostingMediaPreference[];
  avoidances: string[];
  channelAvatarUrl: string | null;
  useChannelAvatarInMedia: boolean;
  watermarkSize?: number;
  watermarkOpacity?: number;
  watermarkX?: number;
  watermarkY?: number;
  watermarkGlass?: boolean;
  onWatermarkGlass?: (value: boolean) => void;
  watermarkLook?: string;
  onWatermarkLook?: (value: string) => void;
  onWatermarkPosition?: (x: number, y: number) => void;
  onMode: (value: string) => void;
  onPreferences: (value: AiPostingMediaPreference[]) => void;
  onAvoidances: (value: string[]) => void;
  onUseChannelAvatarInMedia: (value: boolean) => void;
  onWatermarkSize?: (value: number) => void;
  onWatermarkOpacity?: (value: number) => void;
}) {
  const tx = useUiText();
  return (
    <Card className="space-y-4 bg-neutral-900/60">
      <h2 className="text-lg font-semibold">{tx("Media")}</h2>
      <FormField label={tx("Media for posts")}>
        <CustomSelect
          value={mode}
          onChange={onMode}
          options={[
            {
              value: "found",
              label: tx("Search first"),
              icon: <Images size={16} />,
            },
            {
              value: "ai",
              label: tx("AI generation for every post"),
              icon: <WandSparkles size={16} />,
            },
            {
              value: "hybrid",
              label: tx("Hybrid mode"),
              icon: <Blend size={16} />,
            },
          ]}
        />
      </FormField>
      <p className="text-xs text-neutral-400">
        {mode === "ai"
          ? tx("Every new post gets new AI media. “New media” changes only the open post. Its previous visual direction is remembered and left out of future requests.")
          : mode === "hybrid"
            ? tx("The shares set how the search starts. If no picture fits, AI creates one on the topic of the post.")
            : tx("First we search the enabled sources and open catalogs. If no picture fits, AI creates one.")}
      </p>
      {mode !== "ai" && onImageSearchSources && (
        <FormField label={tx("Where to search")}>
          <Textarea
            aria-label={tx("Where to search")}
            rows={3}
            value={(imageSearchSources ?? DEFAULT_TELEGRAM_AI_POSTING_IMAGE_URLS).join("\n")}
            onChange={(event) => onImageSearchSources(event.target.value.split("\n"))}
            onBlur={(event) => onImageSearchSources(event.target.value.split("\n").map((url) => url.trim()).filter(Boolean))}
            placeholder="https://www.pinterest.com/"
          />
          <p className="text-xs text-neutral-400">{tx("One website link per line. The search follows this order.")}</p>
        </FormField>
      )}
      {mode === "hybrid" && (
        <div className="rounded-lg border border-neutral-800 p-3">
          <MediaPercentSlider
            label={tx("Image search")}
            value={hybridSearchPercent}
            min={0}
            max={100}
            step={1}
            onChange={onHybridSearchPercent}
            complement={tx("AI generation")}
          />
        </div>
      )}
      <ToggleRow
        checked={useChannelAvatarInMedia}
        onChange={onUseChannelAvatarInMedia}
        label={tx("Add the channel picture to media")}
        className="min-h-12 min-w-0 px-3 py-1.5 text-sm"
      />
      {!channelAvatarUrl && useChannelAvatarInMedia ? (
        <p className="text-xs text-amber-300">
          {tx("The channel has no uploaded picture yet.")}
        </p>
      ) : null}
      <p className="-mt-2 text-xs text-neutral-400">
        {tx("Drag the watermark on the preview photo to move it.")}
      </p>
      {useChannelAvatarInMedia ? (
        <div className="grid grid-cols-2 gap-3 rounded-lg border border-blue-900/70 bg-blue-950/20 p-3">
          <MediaPercentSlider label={tx("Watermark size")} value={watermarkSize} min={5} max={30} step={1} onChange={onWatermarkSize} />
          <MediaPercentSlider label={tx("Watermark opacity")} value={watermarkOpacity} min={10} max={100} step={5} onChange={onWatermarkOpacity} />
          <ToggleRow
            checked={watermarkGlass}
            onChange={(value) => onWatermarkGlass?.(value)}
            label="Liquid Glass"
            description={tx("A clear glass look, like the buttons in iOS")}
            className="col-span-2 min-h-12 min-w-0 px-3 py-1.5 text-sm"
          />
          {watermarkGlass ? (
            <div className="col-span-2"><FormField label={tx("Watermark look in glass")}>
              <CustomSelect
                value={watermarkLook}
                onChange={(value) => onWatermarkLook?.(value)}
                options={[
                  { value: "auto", label: tx("Auto: adapts to the photo") },
                  { value: "light", label: tx("Always light (for a picture that blends into the background)") },
                  { value: "glass", label: tx("Glass ball: the picture inside clear glass, in its own colors") },
                  { value: "badge", label: tx("Picture fills the circle, glass on top") },
                ]}
              />
            </FormField></div>
          ) : null}
          {(["X", "Y"] as const).map((axis) => (
            <label key={axis} className="space-y-1 text-sm">
              <span>{axis} (%)</span>
              <DecimalInput
                min={0}
                max={100}
                aria-label={axis}
                value={axis === "X" ? watermarkX : watermarkY}
                onValueChange={(position) =>
                  onWatermarkPosition?.(
                    axis === "X" ? position : watermarkX,
                    axis === "Y" ? position : watermarkY,
                  )
                }
              />
            </label>
          ))}
        </div>
      ) : null}
      <AiPostingMediaPreferenceEditor
        channelId={channelId}
        preferences={preferences}
        onChange={onPreferences}
      />
      {avoidances.length > 0 && (
        <details className="rounded-md border border-neutral-800 p-3">
          <summary className="cursor-pointer text-sm text-neutral-200">
            {tx("Avoid in future media ({count})", { count: avoidances.length })}
          </summary>
          <p className="mt-2 text-xs text-neutral-400">
            {tx("When you press “New media”, the previous direction is added here. Future generations take it into account.")}
          </p>
          <ul className="mt-2 space-y-2">
            {avoidances.map((avoidance, index) => (
              <li
                key={`${avoidance}-${index}`}
                className="flex min-w-0 items-start justify-between gap-2 rounded border border-neutral-800 px-2 py-1.5 text-xs"
              >
                <span className="min-w-0 break-words">{avoidance}</span>
                <IconButton
                  type="button"
                  kind="delete"
                  aria-label={tx("Delete unwanted direction {number}", { number: index + 1 })}
                  title={tx("Stop avoiding")}
                  onClick={() =>
                    onAvoidances(avoidances.filter((_, i) => i !== index))
                  }
                />
              </li>
            ))}
          </ul>
          <Button
            type="button"
            variant="secondary"
            className="mt-2"
            onClick={() => onAvoidances([])}
          >
            {tx("Clear the list")}
          </Button>
        </details>
      )}
    </Card>
  );
}

function MediaPercentSlider({ label, value, min, max, step, onChange, complement }: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange?: (value: number) => void;
  complement?: string;
}) {
  return (
    <div className="min-w-0 text-sm">
      <div className="flex flex-wrap justify-between gap-2">
        <span>{label} <span className="text-blue-200">{value}%</span></span>
        {complement && <span>{complement} {100 - value}%</span>}
      </div>
      <Slider.Root value={[value]} min={min} max={max} step={step}
        onValueChange={([next]) => onChange?.(next)}
        className="relative flex h-8 w-full touch-none select-none items-center">
        <Slider.Track className="relative h-2 grow overflow-hidden rounded-full bg-neutral-800">
          <Slider.Range className="absolute h-full rounded-full bg-blue-500" />
        </Slider.Track>
        <Slider.Thumb aria-label={label} className="block size-4 rounded-full border-2 border-white bg-blue-500 outline-none focus-visible:ring-4 focus-visible:ring-blue-500/40" />
      </Slider.Root>
    </div>
  );
}
