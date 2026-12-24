import { BriefcaseBusiness, Radio } from "lucide-react";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { DashboardMixChart } from "./dashboard-mix-chart";

export function DashboardSalesDestinationChart({
  external,
  internal,
}: {
  external: number;
  internal: number;
}) {
  const ru = useOptionalI18n()?.locale === "ru";
  const number = new Intl.NumberFormat(ru ? "ru" : "en", {
    maximumFractionDigits: 1,
  });

  return (
    <DashboardMixChart
      title={ru ? "Куда продали рекламу" : "Where the ad was sold"}
      format={number.format}
      percent={(value) => (value === null ? "—" : `${number.format(value)}%`)}
      segments={[
        {
          label: ru
            ? "Сделки с размещением в чужих каналах"
            : "Deals including external channels",
          value: external,
          color: "var(--nx-chart-violet, #a78bfa)",
          Icon: Radio,
        },
        {
          label: ru ? "Остальные сделки" : "Other deals",
          value: internal,
          color: "var(--nx-chart-sky, #38bdf8)",
          Icon: BriefcaseBusiness,
        },
      ]}
    />
  );
}
