"use client";

import { AD_SALE_SAVED_WITHOUT_THIS_POST } from "@telegram-system/shared";
import { useOptionalI18n } from "@/providers/i18n-provider";

/** Turns a refused checkout into the text its window shows. The code stays: the v2 window decides by it. */
export function useCheckoutRefusal() {
  const t = useOptionalI18n()?.t;
  return (error: unknown) =>
    t && error instanceof Error && (error as { code?: string }).code === AD_SALE_SAVED_WITHOUT_THIS_POST
      ? Object.assign(new Error(t("adSale.savedWithoutPost")), { code: AD_SALE_SAVED_WITHOUT_THIS_POST })
      : error;
}
