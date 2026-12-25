"use client";

import { FinanceCreateWindow } from "@/components/features/finance/internal/finance-create-window";
import { PromotionCreateWindow } from "@/components/features/growth/ad-campaigns/promotion-create-window";
import { AdSaleCreateWindow } from "@/components/features/growth/ad-sales/ad-sale-create-window";
import { PayLeadsModal } from "@/components/features/growth/ad-sales/pay-leads-modal";
import { useAdSalesChannels } from "@/components/features/growth/ad-sales/use-ad-sales-channels";
import type { CreateKind, CreateSlot } from "@/hooks/use-create-request";

function PayLeadsCreateWindow({ onClose }: { onClose: () => void }) {
  const { channels } = useAdSalesChannels(true);
  return <PayLeadsModal channels={channels} onClose={onClose} />;
}

/** The window of one "＋" row, with the loaders its own page uses. Loaded by `CreateWindowHost` on the first press. */
export function CreateWindows({ kind, slot, onClose }: { kind: CreateKind; slot: CreateSlot | null; onClose: () => void }) {
  if (kind === "sale") return <AdSaleCreateWindow slot={slot} onClose={onClose} />;
  if (kind === "pay-leads") return <PayLeadsCreateWindow onClose={onClose} />;
  if (kind === "mutual-promotion") return <PromotionCreateWindow slot={slot} onClose={onClose} />;
  if (kind === "finance") return <FinanceCreateWindow onClose={onClose} />;
  return null;
}
