import type {
  TelegramAdSale,
  TelegramAdSaleListItem,
} from "@telegram-system/shared";
import { useDealText } from "../use-deal-text";
import { Eye, Forward, MessageCircle, Smile } from "lucide-react";

type PostMetricKey =
  | "viewsCount"
  | "reactionsCount"
  | "forwardsCount"
  | "commentsCount";

export function sumAdSalePostMetric(
  sale: TelegramAdSale | TelegramAdSaleListItem,
  key: PostMetricKey,
) {
  return sale.placements.reduce(
    (total, placement) => total + (placement.telegramPost?.[key] ?? 0),
    0,
  );
}

export function AdSalePostMetrics(props: {
  sale: TelegramAdSale | TelegramAdSaleListItem;
  className?: string;
}) {
  return (
    <PostMetrics
      className={props.className}
      views={sumAdSalePostMetric(props.sale, "viewsCount")}
      reactions={sumAdSalePostMetric(props.sale, "reactionsCount")}
      comments={sumAdSalePostMetric(props.sale, "commentsCount")}
      forwards={sumAdSalePostMetric(props.sale, "forwardsCount")}
    />
  );
}

export function PostMetrics(props: {
  views: number | null;
  reactions: number | null;
  comments: number | null;
  forwards: number | null;
  className?: string;
}) {
  const { t } = useDealText();
  const metrics = [
    { label: t("dealCard.metrics.views"), value: props.views ?? 0, icon: Eye },
    { label: t("dealCard.metrics.reactions"), value: props.reactions ?? 0, icon: Smile },
    { label: t("dealCard.metrics.comments"), value: props.comments ?? 0, icon: MessageCircle },
    { label: t("dealCard.metrics.forwards"), value: props.forwards ?? 0, icon: Forward },
  ];

  return (
    <div
      className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-400 ${props.className ?? ""}`}
      aria-label={t("dealCard.metrics.title")}
    >
      {metrics.map((metric) => (
          <span
            key={metric.label}
            title={metric.label}
            aria-label={`${metric.label}: ${metric.value}`}
            className="inline-flex items-center gap-1 tabular-nums"
          >
            <metric.icon size={13} aria-hidden="true" />
            {metric.value.toLocaleString()}
          </span>
      ))}
    </div>
  );
}
