import type { TelegramAdSaleOrigin } from "@telegram-system/shared";
import { useUiText } from "@/i18n/ui-text";
import Image from "next/image";
import type { DealText } from "../use-deal-text";

export const adSaleOriginOptions: Array<{
  value: TelegramAdSaleOrigin;
  label: string;
  meta?: "Internal" | "External";
  iconEmoji?: string;
  iconUrl?: string;
}> = [
  {
    value: "DIRECT",
    label: "New sales",
    meta: "Internal",
    iconEmoji: "✨",
  },
  {
    value: "DIRECT_EXTERNAL",
    label: "New sales",
    meta: "External",
    iconEmoji: "✨",
  },
  {
    value: "REPEAT",
    label: "Repeat sales",
    iconEmoji: "🔁",
  },
  {
    value: "ADSELL_IO",
    label: "adsell.io",
    iconUrl: "https://adsell.io/assets/img/favicon.png",
  },
  {
    value: "COLLABORATOR_PRO",
    label: "Collaborator.pro",
    iconUrl: "https://collaborator.pro/favicon-collaborator.ico",
  },
  {
    value: "TELEGA_IO",
    label: "telega.io",
    iconUrl:
      "https://telega.io/assets/favicon/apple-icon-57x57-2aeb5d6e58112140bbd8d713400c43578f9d07ecf36346b9d488279db78a4108.png",
  },
];

const ORIGIN_TEXT = {
  "New sales": "dealCard.origin.new", "Repeat sales": "dealCard.origin.repeat",
  Internal: "dealCard.origin.internal", External: "dealCard.origin.external",
} as const;

/** The same options in the interface language; service names stay as they are. */
export function dealOriginOptions(t: DealText) {
  const say = <T extends string>(text: T) => text in ORIGIN_TEXT ? t(ORIGIN_TEXT[text as keyof typeof ORIGIN_TEXT]) : text;
  return adSaleOriginOptions.map((option) => ({ ...option, label: say(option.label), meta: option.meta && say(option.meta) }));
}

export function AdSaleOriginPreview({
  origin,
}: {
  origin: TelegramAdSaleOrigin;
}) {
  const tx = useUiText();
  const option =
    adSaleOriginOptions.find((item) => item.value === origin) ??
    adSaleOriginOptions[0];
  return (
    <span className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap text-sm text-neutral-200">
      {option.iconUrl ? (
        <Image
          src={option.iconUrl}
          alt=""
          width={20}
          height={20}
          unoptimized
          className="h-5 w-5 rounded object-cover"
        />
      ) : (
        <span aria-hidden className="text-base leading-none">
          {option.iconEmoji}
        </span>
      )}
      <span>{tx(option.label)}</span>
      {option.meta ? (
        <span className="rounded-md bg-neutral-800 px-2 py-0.5 text-xs text-neutral-400">
          {tx(option.meta)}
        </span>
      ) : null}
    </span>
  );
}
