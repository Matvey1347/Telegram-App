"use client";

import { useRouter } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import Link from "@/components/navigation/link";
import { PageHeader, SegmentedControl } from "@/components/ui/v2/primitives";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { financeBotAdminHref, type FinanceBotSection } from "../finance/finance-bot-admin-routes";

const labels: Record<FinanceBotSection, [en: string, ru: string]> = {
  overview: ["Overview", "Обзор"],
  ads: ["Ads and promos", "Реклама и промо"],
  monetization: ["Monetization", "Монетизация"],
  users: ["Users", "Пользователи"],
  integrations: ["Integrations", "Интеграции"],
};

/** Head of the bot analytics page in the v2 design; the sections below are the classic ones, themed by v2. */
export function FinanceBotHeaderV2({ botId, environment, section }: {
  botId: string;
  environment: "LOCAL" | "PRODUCTION";
  section: FinanceBotSection;
}) {
  const router = useRouter();
  const ru = useOptionalI18n()?.locale === "ru";
  const language = ru ? 1 : 0;
  return (
    <div className="mb-5 space-y-3">
      <Link href="/telegram-bots" className="inline-flex min-h-11 items-center gap-1 text-[15px] text-neutral-400">
        <ChevronLeft size={18} aria-hidden /> {ru ? "Все боты" : "All bots"}
      </Link>
      <PageHeader title={ru ? "Аналитика бота" : "Bot analytics"} />
      <SegmentedControl
        tabs
        ariaLabel={ru ? "Разделы аналитики" : "Analytics sections"}
        value={section}
        onChange={(next) => router.push(financeBotAdminHref(botId, next, environment))}
        options={(Object.keys(labels) as FinanceBotSection[]).map((id) => ({ value: id, label: labels[id][language] }))}
      />
    </div>
  );
}
