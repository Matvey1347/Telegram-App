import type { CrmBoardStatus } from "@telegram-system/shared";
import { BriefcaseBusiness, CalendarClock, CircleDashed, CirclePause, MessageCircleOff, XCircle, Gem, Handshake, Waves } from "lucide-react";

export const crmStatusColumns = [
  { key: "VIP", label: "VIP", Icon: Gem, iconClass: "text-violet-300" },
  { key: "VP", label: "ВП", Icon: Handshake, iconClass: "text-emerald-300" },
  { key: "LEADS", label: "Заливы", Icon: Waves, iconClass: "text-cyan-300" },
  { key: "UNCLASSIFIED", label: "Без статуса", Icon: CircleDashed, iconClass: "text-neutral-400" },
  { key: "INTERESTED", label: "В работе", Icon: BriefcaseBusiness, iconClass: "text-sky-300" },
  { key: "CLOSED", label: "Отказался покупать", compactLabel: "Отказ", Icon: XCircle, iconClass: "text-red-400" },
  { key: "HUMAN_REVIEW", label: "Подвешенное состояние", compactLabel: "На паузе", Icon: CirclePause, iconClass: "text-amber-300" },
  { key: "NO_REPLY", label: "Не ответил", Icon: MessageCircleOff, iconClass: "text-neutral-400" },
  { key: "SCHEDULED", label: "Запланированные", compactLabel: "По плану", Icon: CalendarClock, iconClass: "text-blue-300" },
] as const satisfies Array<{ key: CrmBoardStatus; label: string; compactLabel?: string; Icon: typeof BriefcaseBusiness; iconClass: string }>;


export const crmStatusTone = "border-neutral-700 text-white hover:bg-neutral-800";
