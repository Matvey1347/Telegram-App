"use client";

import { useOptionalI18n } from "@/providers/i18n-provider";

/** Turns a refused checkout into the text its window shows; any other failure stays as it came. */
export function useCheckoutRefusal() {
  const t = useOptionalI18n()?.t;
  return (error: unknown) =>
    t && error instanceof Error && (error as { code?: string }).code === "AD_SALE_SAVED_WITHOUT_THIS_POST"
      ? new Error(t("adSale.savedWithoutPost"))
      : error;
}
