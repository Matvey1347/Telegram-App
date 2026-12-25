"use client";

import { useRouter } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import Link from "@/components/navigation/link";
import { PageHeader, SegmentedControl } from "@/components/ui/v2/primitives";
import { BotRuntimeAvatar } from "../bot-runtime-avatar";
import { financeBotAdminHref, financeBotSections, type FinanceBotSection } from "../finance/finance-bot-admin-routes";
import { groshlyAvatarUrl } from "./bot-presentation";
import { useBotText } from "./use-bot-text";

/** Head of the Groshly panel in the v2 design: whose panel it is, which version, and its sections. */
export function FinanceBotHeaderV2({ botId, environment, section }: {
  botId: string;
  environment: "LOCAL" | "PRODUCTION";
  section: FinanceBotSection;
}) {
  const router = useRouter();
  const say = useBotText();
  return (
    <div className="mb-5 space-y-3">
      <Link href="/telegram-bots" className="inline-flex min-h-11 items-center gap-1 text-[15px] text-neutral-400">
        <ChevronLeft size={18} aria-hidden /> {say("botPanel.back")}
      </Link>
      <div className="flex items-center gap-3">
        <BotRuntimeAvatar type="FINANCE" avatarUrl={groshlyAvatarUrl(environment)} />
        <div className="min-w-0 flex-1">
          <PageHeader title="Groshly" subtitle={say(environment === "LOCAL" ? "botPanel.local" : "botPanel.production")} />
        </div>
      </div>
      <SegmentedControl
        tabs
        ariaLabel={say("botPanel.sections")}
        value={section}
        onChange={(next) => router.push(financeBotAdminHref(botId, next, environment))}
        options={financeBotSections.map((id) => ({ value: id, label: say(`botPanel.${id}`) }))}
      />
    </div>
  );
}
