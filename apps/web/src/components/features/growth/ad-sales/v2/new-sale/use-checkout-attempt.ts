import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AD_SALE_CHECKOUT_KEY_USED, AD_SALE_SAVED_WITHOUT_THIS_POST, type TelegramAdSale, type TelegramAdSaleCheckoutAttempt } from "@telegram-system/shared";
import { telegramAdSalesApi } from "@/lib/api";
import {
  AdSalePostFailure, clearAdSaleCheckoutAttempt, clearAdSaleCheckoutUncertainty, getAdSaleCheckoutWorkspace, isAdSaleCheckoutWorkspace, setAdSaleCheckoutAttempt,
} from "@/lib/features/growth/ad-sale-checkout-attempt";
import {
  adSaleAttemptOf, findAdSaleAttempt, fingerprint, postTarget, saveAdSaleAttempt, shareAdSaleAttempt, UNKNOWN, untoldAdSaleAttempts, type AdSaleAttempt,
} from "@/lib/features/growth/ad-sale-sent-attempts";
import { ApiStreamError } from "@/lib/http/api-progress";
import { useOptionalBackgroundModal } from "@/providers/background-modal-provider";
import { useI18n } from "@/providers/i18n-provider";
import { useAppToast } from "@/providers/toast-provider";
import type { AdSaleModalProps } from "../../ad-sale-modal-controller";

export const saleHref = (saleId: string) => `/ad-sales/sales?saleId=${encodeURIComponent(saleId)}`;

/** A deal that is there. Of this form: recorded with other answers, or without its post. Or of an earlier one. */
export type RecordedDeal = { kind: "changed" | "noPost" | "earlier" | "earlierNoPost" | "earlierChanged"; saleId: string | null; attempt: AdSaleAttempt };
const recorded = (answer: TelegramAdSaleCheckoutAttempt | "absent" | undefined) => answer !== "absent" && Boolean(answer?.recorded);
type SentForm = { draftIds: string[]; savedDraftId?: string; draftKey?: string; contact: string };

/**
 * What the seller answered. The price list figures may be counted anew between two presses, and the shares of a total with them.
 * The account of a sale paid later is the chosen one: whether it could be sent depends on a list that loads, and it may be closed since.
 */
const answers = ({ placements, chosenAccountId, ...sale }: Parameters<AdSaleModalProps["onSubmit"]>[0]) => ({ ...sale,
  ...(sale.paymentLater ? { accountId: chosenAccountId } : {}), placements: placements.map(item =>
  ({ ...item, recommendedPrice: 0, minimumPrice: 0, expectedViews: 0, agreedPrice: sale.priceAllocation ? 0 : item.agreedPrice })) });
const withoutPostChoice = (payload: Parameters<AdSaleModalProps["onSubmit"]>[0]) => {
  const normalized = answers(payload);
  return fingerprint({ ...normalized, placements: normalized.placements.map(({ telegramPostId: _post, postPlan: _plan, ...item }) => item) });
};

const lacksPost = (posts: string[], found: TelegramAdSaleCheckoutAttempt) =>
  posts.some(post => !found.placements?.some(item => item.postReady && postTarget(item.channelId, item.scheduledAt) === post));

/**
 * Sends the sale and, when no clear answer came, asks the server by the key what became of it. The same form always goes
 * out under the same key, so the server records it once; a recorded deal counts as done only when its posts are planned.
 */
export function useCheckoutAttempt({ open, onSubmit: send }: Pick<AdSaleModalProps, "open" | "onSubmit">) {
  const { t } = useI18n(), router = useRouter(), background = useOptionalBackgroundModal(), { pushToast } = useAppToast();
  const [deals, setRecorded] = useState<RecordedDeal[]>([]);
  const addRecorded = (deal: RecordedDeal) => setRecorded(list => [...list.filter(item => item.attempt.key !== deal.attempt.key), deal]);
  /** The form on the screen; the window keeps it up to date. */
  const formRef = useRef<SentForm>({ draftIds: [], contact: "" });
  const hidden = useRef(false);
  useEffect(() => { hidden.current = Boolean(background && !background.visible); });

  const attemptNow = (workspaceId: string) =>
    adSaleAttemptOf(formRef.current.draftIds, formRef.current.savedDraftId, workspaceId, formRef.current.draftKey);
  /** "absent": the API is older than the page (it deploys after it) and has no lookup, nor `rejectReplay`.
   * undefined: it did not answer, which alone does not stop a sale that only this browser has. */
  const look = (key: string, workspaceId: string) => telegramAdSalesApi.findCheckoutAttempt(key, workspaceId)
    .catch(error => (error as { response?: { status?: number } }).response?.status === 404 ? "absent" as const : undefined);
  /** The same for a form that was sent: without the server's answer nothing is done. */
  const ask = async (key: string, workspaceId: string) => {
    const answer = await look(key, workspaceId);
    if (answer === undefined) throw new Error(t("newSale.noAnswer"));
    return answer;
  };
  const read = async (key: string, workspaceId: string, mayExist: boolean) => {
    const answer = await (mayExist ? ask : look)(key, workspaceId);
    return answer === "absent" ? { known: false as const } : { known: true as const, found: answer };
  };

  const submit: AdSaleModalProps["onSubmit"] = async (payload, workspaceId) => {
    const workspace = workspaceId ?? getAdSaleCheckoutWorkspace();
    const sent = fingerprint(answers(payload));
    const { key, sent: had } = attemptNow(workspace);
    // A draft that was saved for other devices, or came from one: a deal under its key may be theirs.
    const shared = Boolean(formRef.current.savedDraftId || formRef.current.draftKey);
    const lookup = await read(key, workspace, shared || had !== undefined), earlier = lookup.found;
    // Read after the answer: another tab may have sent the sale while the server was answering.
    const before = attemptNow(workspace);
    const posts = payload.placements.filter(item => item.managedPostDraft).map(item => postTarget(item.channelId, item.scheduledAt));
    const known = before.sent !== undefined, mixed = before.mixed || (known && before.sent !== sent);
    // Only a newly selected published post may be compared by the server; other edited answers still stop here.
    const addedPost = Boolean(earlier?.recorded && !before.mixed && before.postlessSent && payload.placements.some(item => item.telegramPostId) &&
      before.postlessSent === withoutPostChoice(payload) && before.postlessPlans?.length === payload.placements.length &&
      payload.placements.every((item, index) => item.telegramPostId || (item.postPlan ?? null) === before.postlessPlans?.[index]));
    const unproven = earlier?.recorded !== false || shared;
    const postlessSent = payload.placements.every(item => !item.telegramPostId && !item.managedPostDraft) ? withoutPostChoice(payload) : undefined;
    const postlessPlans = postlessSent ? payload.placements.map(item => item.postPlan ?? null) : undefined;
    const attempt: AdSaleAttempt = { ...before, sent, postlessSent, postlessPlans, mixed, unproven, posts, contact: formRef.current.contact, told: false, at: Date.now() };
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
      saveAdSaleAttempt({ ...before, mixed, sent: before.sent === sent ? UNKNOWN : before.sent ?? UNKNOWN, told: true }, workspace);
      addRecorded({ kind: "changed", saleId, attempt });
      return new Error(t("newSale.recordedBefore"));
    };
    // A deal that this form was never sent for is another device's. The server compares the price, the places and the
    // payment, but not the seller, the origin or a post taken out, so its "yes" would lose what was changed here.
    if (earlier?.recorded && (!earlier.placements || !known || before.mixed || (before.sent !== sent && !addedPost))) throw changed(earlier.saleId);
    saveAdSaleAttempt(attempt, workspace);
    setAdSaleCheckoutAttempt(attempt.key, workspace);
    let untrustedSuccess = false;
    try {
      // A first sending, or one with other answers, asks the server to refuse a key that already has a deal.
      const fresh = lookup.known && earlier !== undefined && ((mixed && !addedPost) || !known);
      const result = await send(fresh ? { ...payload, rejectReplay: true } : payload, workspaceId);
      if (addedPost && before.unproven) { untrustedSuccess = true; throw changed(earlier?.saleId ?? null); }
      done();
      return result;
    } catch (error) {
      if (untrustedSuccess) throw error;
      if (addedPost) saveAdSaleAttempt(before, workspace);
      const code = (error as { code?: unknown }).code, refused = typeof code === "string", withoutPost = code === AD_SALE_SAVED_WITHOUT_THIS_POST;
      const nothingSent = () => {
        saveAdSaleAttempt(before, workspace);
        if (!before.sent) clearAdSaleCheckoutUncertainty({ workspaceId: workspace, key: attempt.key });
      };
      // These two say that a deal is there, with whatever status they come: it is looked up like any lost answer.
      if (error instanceof ApiStreamError && error.status < 500 && !error.afterProgress && code !== AD_SALE_CHECKOUT_KEY_USED && !withoutPost) { nothingSent(); throw error; }
      const found = await ask(attempt.key, workspace).catch(silent => { throw refused ? error : silent; });
      // An older API cannot be asked: the reason stands and the next press sends the same request again.
      if (found === "absent") throw error;
      if (!found.recorded) {
        if (!refused) throw new Error(t("newSale.notRecorded"));
        nothingSent();
        throw error;
      }
      // The server has compared the sale and found all of it but the post, so another press would hear the same.
      if (withoutPost) {
        addRecorded({ kind: "noPost", saleId: found.saleId, attempt }); throw error;
      }
      // A post failure comes only after the server has accepted this request as the deal's.
      const accepted = error instanceof AdSalePostFailure;
      if (accepted) saveAdSaleAttempt({ ...attempt, unproven: false }, workspace);
      if (code === AD_SALE_CHECKOUT_KEY_USED || !found.placements || (mixed && !accepted && !addedPost)) throw changed(found.saleId);
      if (!lacksPost(posts, found)) {
        // A deal that was there before the sending, or could have been, may hold other answers than the form. Nothing
        // is concluded: the next press sends again, and the server compares.
        if (!accepted && !refused && earlier?.recorded !== false) throw new Error(t("newSale.noAnswer"));
        return show(found.saleId);
      }
      addRecorded({ kind: "noPost", saleId: found.saleId, attempt });
      const reason = error instanceof AdSalePostFailure ? error.reason : refused && error instanceof Error ? error.message : "";
      throw new Error(t("newSale.recordedWithoutPost", { reason: reason && ` (${reason})` }));
    }
  };

  const onSubmit: AdSaleModalProps["onSubmit"] = async (payload, workspaceId) => {
    setRecorded(list => list.filter(item => item.kind.startsWith("earlier")));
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
      // All of them: one that stays unrecorded must not hide an older one. The store keeps at most 50.
      for (const attempt of untoldAdSaleAttempts(workspace).reverse()) {
        // While the server is silent nothing is said: the next press asks again.
        const found = await telegramAdSalesApi.findCheckoutAttempt(attempt.key, workspace).catch(() => undefined);
        // A server that does not answer is not asked fifty times.
        if (left || !isAdSaleCheckoutWorkspace(workspace) || !found) return;
        if (!found.recorded) continue;
        saveAdSaleAttempt({ ...attempt, told: true }, workspace);
        // Which answers got through is not known when several went out: the draft then stays.
        const kind = attempt.mixed || attempt.unproven ? "earlierChanged" : lacksPost(attempt.posts ?? [], found) ? "earlierNoPost" : "earlier";
        addRecorded({ kind, saleId: found.saleId, attempt });
      }
    })();
    return () => { left = true; };
  }, [open]);

  return {
    onSubmit, formRef, recorded: deals, forget: () => setRecorded([]),
    /** The key a draft goes out under. */
    keyOf: (draftIds: string[], savedDraftId: string | undefined, draftKey: string | undefined, workspaceId = getAdSaleCheckoutWorkspace()) =>
      adSaleAttemptOf(draftIds, savedDraftId, workspaceId, draftKey).key,
    /** The key goes to the server with a saved draft: from now on another device may record a deal under it. */
    shareKey: (draftIds: string[], savedDraftId: string | undefined, draftKey: string | undefined, workspaceId = getAdSaleCheckoutWorkspace()) =>
      shareAdSaleAttempt(adSaleAttemptOf(draftIds, savedDraftId, workspaceId, draftKey), workspaceId),
    dealExists: async (key: string, workspaceId = getAdSaleCheckoutWorkspace()) => recorded(await look(key, workspaceId)),
    /** The client of the form that was already sent from this draft; undefined when it was not. */
    sentContact: (draftIds: string[], draftKey: string | undefined, workspaceId = getAdSaleCheckoutWorkspace()) => {
      const attempt = findAdSaleAttempt(draftIds, workspaceId, draftKey);
      return attempt?.sent ? attempt.contact ?? "" : undefined;
    },
    /** Whether an earlier press of this form was recorded. Fails when the server is silent. */
    isRecorded: async (workspaceId = getAdSaleCheckoutWorkspace()) => {
      const attempt = attemptNow(workspaceId);
      return recorded(await (attempt.sent ? ask : look)(attempt.key, workspaceId));
    },
    /** Nothing was recorded and the form has to change: its suggested time may move again. The key stays. */
    release: (workspaceId = getAdSaleCheckoutWorkspace()) => {
      const attempt = attemptNow(workspaceId);
      saveAdSaleAttempt({ ...attempt, mixed: attempt.mixed || attempt.sent !== undefined, sent: undefined }, workspaceId);
    },
    /** The seller says that this is another sale: from now on the form has a key of its own. */
    startAnother: (workspaceId = getAdSaleCheckoutWorkspace()) => {
      const { key } = attemptNow(workspaceId), next = crypto.randomUUID();
      clearAdSaleCheckoutAttempt(key, workspaceId);
      saveAdSaleAttempt({ key: next, draftIds: formRef.current.draftIds, at: Date.now() }, workspaceId);
      setRecorded([]);
      return next;
    },
  };
}
