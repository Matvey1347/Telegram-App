import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AD_SALE_CHECKOUT_KEY_USED, type TelegramAdSale, type TelegramAdSaleCheckoutAttempt } from "@telegram-system/shared";
import { telegramAdSalesApi } from "@/lib/api";
import {
  AdSalePostFailure, clearAdSaleCheckoutAttempt, clearAdSaleCheckoutUncertainty, getAdSaleCheckoutWorkspace, isAdSaleCheckoutWorkspace, setAdSaleCheckoutAttempt,
} from "@/lib/features/growth/ad-sale-checkout-attempt";
import {
  adSaleAttemptOf, findAdSaleAttempt, fingerprint, postTarget, saveAdSaleAttempt, UNKNOWN, untoldAdSaleAttempts, type AdSaleAttempt,
} from "@/lib/features/growth/ad-sale-sent-attempts";
import { ApiStreamError } from "@/lib/http/api-progress";
import { useOptionalBackgroundModal } from "@/providers/background-modal-provider";
import { useI18n } from "@/providers/i18n-provider";
import { useAppToast } from "@/providers/toast-provider";
import type { AdSaleModalProps } from "../../ad-sale-modal-controller";

export const saleHref = (saleId: string) => `/ad-sales/sales?saleId=${encodeURIComponent(saleId)}`;

/** A deal that is there. Of this form: recorded with other answers, or without its post. Or of an earlier one. */
export type RecordedDeal = { kind: "changed" | "noPost" | "earlier" | "earlierNoPost"; saleId: string | null; attempt: AdSaleAttempt };
type SentForm = { draftIds: string[]; savedDraftId?: string; contact: string };

/** What the seller answered. The price list figures may be counted anew between two presses, and the shares of a total with them. */
const answers = ({ placements, ...sale }: Parameters<AdSaleModalProps["onSubmit"]>[0]) => ({ ...sale, placements: placements.map(item =>
  ({ ...item, recommendedPrice: 0, minimumPrice: 0, expectedViews: 0, agreedPrice: sale.priceAllocation ? 0 : item.agreedPrice })) });

const lacksPost = (posts: string[], found: TelegramAdSaleCheckoutAttempt) =>
  posts.some(post => !found.placements?.some(item => item.postReady && postTarget(item.channelId, item.scheduledAt) === post));

/**
 * Sends the sale and, when no clear answer came, asks the server by the key what became of it. The same form always goes
 * out under the same key, so the server records it once; a recorded deal counts as done only when its posts are planned.
 */
export function useCheckoutAttempt({ open, onSubmit: send }: Pick<AdSaleModalProps, "open" | "onSubmit">) {
  const { t } = useI18n(), router = useRouter(), background = useOptionalBackgroundModal(), { pushToast } = useAppToast();
  const [recorded, setRecorded] = useState<RecordedDeal>();
  /** The form on the screen; the window keeps it up to date. */
  const formRef = useRef<SentForm>({ draftIds: [], contact: "" });
  const hidden = useRef(false);
  useEffect(() => { hidden.current = Boolean(background && !background.visible); });

  const attemptNow = (workspaceId: string) => adSaleAttemptOf(formRef.current.draftIds, formRef.current.savedDraftId, workspaceId);
  const ask = (key: string, workspaceId: string) =>
    telegramAdSalesApi.findCheckoutAttempt(key, workspaceId).catch(() => { throw new Error(t("newSale.noAnswer")); });

  const submit: AdSaleModalProps["onSubmit"] = async (payload, workspaceId) => {
    const workspace = workspaceId ?? getAdSaleCheckoutWorkspace();
    const before = attemptNow(workspace), sent = fingerprint(answers(payload));
    const posts = payload.placements.filter(item => item.managedPostDraft).map(item => postTarget(item.channelId, item.scheduledAt));
    const attempt: AdSaleAttempt = { ...before, sent, posts, contact: formRef.current.contact, told: false, at: Date.now() };
    const done = () => {
      saveAdSaleAttempt({ ...attempt, told: true }, workspace);
      clearAdSaleCheckoutAttempt(attempt.key, workspace);
    };
    const show = (saleId: string | null) => {
      done();
      if (saleId && !hidden.current && isAdSaleCheckoutWorkspace(workspace)) router.push(saleHref(saleId));
      pushToast(t("newSale.saleRecorded"), "success");
      // The window only needs to know that the deal is there.
      return { sale: { id: saleId } as TelegramAdSale };
    };
    /** The deal is there with other answers. Its key stays with the form, so no press makes a second one by itself. */
    const changed = (saleId: string | null) => {
      saveAdSaleAttempt({ ...before, sent: before.sent === sent ? UNKNOWN : before.sent ?? UNKNOWN, told: true }, workspace);
      setRecorded({ kind: "changed", saleId, attempt });
      return new Error(t("newSale.recordedBefore"));
    };
    if (before.sent) {
      const found = await ask(before.key, workspace);
      if (found.recorded && (before.sent !== sent || !found.placements)) throw changed(found.saleId);
      if (found.recorded && !lacksPost(posts, found)) return show(found.saleId);
      // Not recorded, or without its post: the same request records it or finishes the post, never a second deal.
    }
    saveAdSaleAttempt(attempt, workspace);
    setAdSaleCheckoutAttempt(attempt.key, workspace);
    try {
      const result = await send(before.sent === sent ? payload : { ...payload, rejectReplay: true }, workspaceId);
      done();
      return result;
    } catch (error) {
      const code = (error as { code?: unknown }).code, refused = typeof code === "string";
      const nothingSent = () => {
        saveAdSaleAttempt(before, workspace);
        if (!before.sent) clearAdSaleCheckoutUncertainty({ workspaceId: workspace, key: attempt.key });
      };
      if (error instanceof ApiStreamError && error.status < 500) { nothingSent(); throw error; }
      const found = await ask(attempt.key, workspace).catch(silent => { throw refused ? error : silent; });
      if (!found.recorded) {
        if (!refused) throw new Error(t("newSale.notRecorded"));
        nothingSent();
        throw error;
      }
      if (code === AD_SALE_CHECKOUT_KEY_USED || !found.placements) throw changed(found.saleId);
      if (!lacksPost(posts, found)) return show(found.saleId);
      setRecorded({ kind: "noPost", saleId: found.saleId, attempt });
      const reason = error instanceof AdSalePostFailure ? error.reason : refused && error instanceof Error ? error.message : "";
      throw new Error(t("newSale.postMissing", { reason: reason && ` (${reason})` }));
    }
  };

  const onSubmit: AdSaleModalProps["onSubmit"] = async (payload, workspaceId) => {
    setRecorded(current => current?.kind.startsWith("earlier") ? current : undefined);
    try {
      return await submit(payload, workspaceId);
    } catch (error) {
      // The open window shows the reason itself.
      if (hidden.current && error instanceof Error) pushToast(error.message, "error");
      throw error;
    }
  };

  useEffect(() => {
    if (!open) return;
    let left = false;
    const workspace = getAdSaleCheckoutWorkspace();
    void (async () => {
      for (const attempt of untoldAdSaleAttempts(workspace).slice(-3)) {
        // While the server is silent nothing is said: the next press asks again.
        const found = await telegramAdSalesApi.findCheckoutAttempt(attempt.key, workspace).catch(() => undefined);
        if (left || !isAdSaleCheckoutWorkspace(workspace)) return;
        if (!found?.recorded) continue;
        saveAdSaleAttempt({ ...attempt, told: true }, workspace);
        setRecorded({ kind: lacksPost(attempt.posts ?? [], found) ? "earlierNoPost" : "earlier", saleId: found.saleId, attempt });
      }
    })();
    return () => { left = true; };
  }, [open]);

  return {
    onSubmit, formRef, recorded, forget: () => setRecorded(undefined),
    /** The client of the form that was already sent from this draft; undefined when it was not. */
    sentContact: (draftIds: string[], workspaceId = getAdSaleCheckoutWorkspace()) => {
      const attempt = findAdSaleAttempt(draftIds, workspaceId);
      return attempt?.sent ? attempt.contact ?? "" : undefined;
    },
    /** Whether an earlier press of this form was recorded. Fails when the server is silent. */
    isRecorded: async (workspaceId = getAdSaleCheckoutWorkspace()) => {
      const attempt = attemptNow(workspaceId);
      return Boolean(attempt.sent) && (await ask(attempt.key, workspaceId)).recorded;
    },
    /** Nothing was recorded and the form has to change: its suggested time may move again. The key stays. */
    release: (workspaceId = getAdSaleCheckoutWorkspace()) => saveAdSaleAttempt({ ...attemptNow(workspaceId), sent: undefined }, workspaceId),
    /** The seller says that this is another sale: from now on the form has a key of its own. */
    startAnother: (workspaceId = getAdSaleCheckoutWorkspace()) => {
      const { key } = attemptNow(workspaceId);
      clearAdSaleCheckoutAttempt(key, workspaceId);
      saveAdSaleAttempt({ key: crypto.randomUUID(), draftIds: formRef.current.draftIds, at: Date.now() }, workspaceId);
      setRecorded(undefined);
    },
  };
}
