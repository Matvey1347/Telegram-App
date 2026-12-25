"use client";

import { useEffect } from "react";
import { FinanceCreateWindow } from "@/components/features/finance/internal/finance-create-window";
import { PromotionCreateWindow } from "@/components/features/growth/ad-campaigns/promotion-create-window";
import { AdSaleCreateWindow } from "@/components/features/growth/ad-sales/ad-sale-create-window";
import { PayLeadsModal } from "@/components/features/growth/ad-sales/pay-leads-modal";
import { useAdSalesChannels } from "@/components/features/growth/ad-sales/use-ad-sales-channels";
import type { CreateKind, CreateSlot } from "@/hooks/use-create-request";
import type { I18nNamespace } from "@/i18n/catalog";
import { useI18n } from "@/providers/i18n-provider";

/** Texts of the pages that own the windows; other pages do not load them. */
const NAMESPACES: readonly I18nNamespace[] = ["ad-sales/common", "telegram/posts/common"];

function PayLeadsCreateWindow({ onClose }: { onClose: () => void }) {
  const { channels } = useAdSalesChannels(true);
  return <PayLeadsModal channels={channels} onClose={onClose} />;
}

/** The window of one "＋" row, with the loaders its own page uses. Loaded by `CreateWindowHost` on the first press. */
export function CreateWindows({ kind, slot, onClose }: { kind: CreateKind; slot: CreateSlot | null; onClose: () => void }) {
  const { ensureNamespaces, hasNamespaces } = useI18n();
  useEffect(() => {
    void ensureNamespaces(NAMESPACES);
  }, [ensureNamespaces]);
  // A window shown before its texts arrive would show their keys.
  if (!hasNamespaces(NAMESPACES)) return null;
  if (kind === "sale") return <AdSaleCreateWindow slot={slot} onClose={onClose} />;
  if (kind === "pay-leads") return <PayLeadsCreateWindow onClose={onClose} />;
  if (kind === "mutual-promotion") return <PromotionCreateWindow slot={slot} onClose={onClose} />;
  if (kind === "own-channels") return <PromotionCreateWindow first="OWN_CHANNELS" slot={slot} onClose={onClose} />;
  if (kind === "finance") return <FinanceCreateWindow onClose={onClose} />;
  return null;
}
