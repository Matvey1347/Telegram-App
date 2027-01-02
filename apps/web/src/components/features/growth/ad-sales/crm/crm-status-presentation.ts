import type { CrmBoardStatus, CrmManualSalesStatus } from "@telegram-system/shared";
import { BriefcaseBusiness, CalendarClock, CircleDashed, CirclePause, MessageCircleOff, XCircle, Handshake, Waves } from "lucide-react";

/** Labels are English sources: render them through `useUiText()`. */
export const crmStatusColumns = [
  { key: "VP", label: "Cross-promo", Icon: Handshake, iconClass: "text-emerald-300" },
  { key: "LEADS", label: "Lead deals", Icon: Waves, iconClass: "text-cyan-300" },
  { key: "UNCLASSIFIED", label: "No status", Icon: CircleDashed, iconClass: "text-neutral-400" },
  { key: "INTERESTED", label: "In progress", Icon: BriefcaseBusiness, iconClass: "text-sky-300" },
  { key: "CLOSED", label: "Declined to buy", compactLabel: "Declined", Icon: XCircle, iconClass: "text-red-400" },
  { key: "HUMAN_REVIEW", label: "Pending", compactLabel: "On hold", Icon: CirclePause, iconClass: "text-amber-300" },
  { key: "NO_REPLY", label: "No reply", Icon: MessageCircleOff, iconClass: "text-neutral-400" },
  { key: "SCHEDULED", label: "Scheduled", compactLabel: "Planned", Icon: CalendarClock, iconClass: "text-blue-300" },
] as const satisfies Array<{ key: CrmBoardStatus; label: string; compactLabel?: string; Icon: typeof BriefcaseBusiness; iconClass: string }>;

/** Price per lead and channels are shown only for «Заливы» clients; for the rest they stay saved, just not shown. */
export const showsLeadTerms = (status: CrmBoardStatus | CrmManualSalesStatus | null | undefined) => status === "LEADS";

export const crmStatusTone = "border-neutral-700 text-white hover:bg-neutral-800";
