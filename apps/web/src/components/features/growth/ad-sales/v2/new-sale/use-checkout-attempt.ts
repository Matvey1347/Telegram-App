import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AD_SALE_CHECKOUT_KEY_USED, type TelegramAdSale } from "@telegram-system/shared";
import { telegramAdSalesApi } from "@/lib/api";
import {
  clearAdSaleCheckoutAttempt, clearAdSaleCheckoutUncertainty, getAdSaleCheckoutAttemptContext, getAdSaleCheckoutDrafts,
  isAdSaleCheckoutUncertain, isAdSaleCheckoutWorkspace, rememberAdSaleCheckoutDrafts,
} from "@/lib/features/growth/ad-sale-checkout-attempt";
import { ApiStreamError } from "@/lib/http/api-progress";
import { useOptionalBackgroundModal } from "@/providers/background-modal-provider";
import { useI18n } from "@/providers/i18n-provider";
import { useAppToast } from "@/providers/toast-provider";
import type { AdSaleModalProps } from "../../ad-sale-modal-controller";

export const saleHref = (saleId: string) => `/ad-sales/sales?saleId=${encodeURIComponent(saleId)}`;

/** The deal recorded under the attempt's key, or null: then the same key may be sent again. Fails when the server is silent. */
async function lookUp(workspaceId?: string) {
  const attempt = getAdSaleCheckoutAttemptContext(workspaceId);
  const { saleId } = await telegramAdSalesApi.findCheckoutAttempt(attempt.key, attempt.workspaceId);
  if (saleId) clearAdSaleCheckoutAttempt(attempt.key, attempt.workspaceId);
  else clearAdSaleCheckoutUncertainty(attempt);
  return saleId;
}

/**
 * Sends the sale and, when no clear answer came, asks the server by the key what became of it: a recorded deal is opened,
 * one that was not recorded may be sent again under the same key. So the user is never left to guess and never gets a copy.
 */
export function useCheckoutAttempt({ open, onSubmit: send }: Pick<AdSaleModalProps, "open" | "onSubmit">) {
  const { t } = useI18n(), router = useRouter(), background = useOptionalBackgroundModal(), { pushToast } = useAppToast();
  /** An earlier deal that turned out to be recorded, with the drafts it was sent from. */
  const [recorded, setRecorded] = useState<{ saleId: string; draftIds: string[] }>();
  /** Drafts of the form on the screen. */
  const draftIdsRef = useRef<string[]>([]);
  const hidden = useRef(false);
  useEffect(() => { hidden.current = Boolean(background && !background.visible); });

  const submit: AdSaleModalProps["onSubmit"] = async (payload, workspaceId) => {
    const show = (saleId: string) => {
      if (!hidden.current && isAdSaleCheckoutWorkspace(getAdSaleCheckoutAttemptContext(workspaceId).workspaceId)) router.push(saleHref(saleId));
      pushToast(t("newSale.saleRecorded"), "success");
      // The window only needs to know that the deal is there.
      return { sale: { id: saleId } as TelegramAdSale };
    };
    if (isAdSaleCheckoutUncertain(workspaceId)) {
      const sent = getAdSaleCheckoutDrafts(workspaceId);
      const saleId = await lookUp(workspaceId).catch(() => { throw new Error(t("newSale.noAnswer")); });
      if (saleId && sent.some(id => draftIdsRef.current.includes(id))) return show(saleId);
      // The earlier deal was another one; this one goes with a key of its own.
      if (saleId) setRecorded({ saleId, draftIds: sent });
    }
    rememberAdSaleCheckoutDrafts(draftIdsRef.current, workspaceId);
    try {
      return await send(payload, workspaceId);
    } catch (error) {
      if (error instanceof ApiStreamError && error.status < 500) throw error;
      const code = (error as { code?: unknown }).code, refused = typeof code === "string";
      const saleId = await lookUp(workspaceId).catch(() => { throw refused ? error : new Error(t("newSale.noAnswer")); });
      if (!saleId) throw refused ? error : new Error(t("newSale.notRecorded"));
      if (code !== AD_SALE_CHECKOUT_KEY_USED) return show(saleId);
      // The answers were changed after the first try got through: both the deal and the changed form are kept.
      setRecorded({ saleId, draftIds: [] });
      throw new Error(t("newSale.recordedBefore"));
    }
  };

  const onSubmit: AdSaleModalProps["onSubmit"] = async (payload, workspaceId) => {
    try {
      return await submit(payload, workspaceId);
    } catch (error) {
      // The open window shows the reason itself.
      if (hidden.current && error instanceof Error) pushToast(error.message, "error");
      throw error;
    }
  };

  useEffect(() => {
    if (!open || !isAdSaleCheckoutUncertain()) return;
    const sent = getAdSaleCheckoutDrafts();
    // While the server is silent nothing is said: the next press asks again.
    lookUp().then(saleId => { if (saleId) setRecorded({ saleId, draftIds: sent }); }, () => undefined);
  }, [open]);

  return { onSubmit, draftIdsRef, recorded, forget: () => setRecorded(undefined) };
}
