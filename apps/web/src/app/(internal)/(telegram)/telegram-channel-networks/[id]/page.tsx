"use client";

import { useParams } from "next/navigation";
import { TelegramNetworkDetailWorkspace } from "@/components/features/telegram/telegram/telegram-network-detail-workspace";

export default function Page() {
  const { id } = useParams<{ id: string }>();
  return <TelegramNetworkDetailWorkspace id={id} />;
}
