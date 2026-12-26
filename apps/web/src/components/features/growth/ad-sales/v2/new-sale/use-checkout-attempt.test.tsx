import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { AD_SALE_CHECKOUT_KEY_USED, AD_SALE_SAVED_WITHOUT_THIS_POST } from "@telegram-system/shared";
import { AdSalePostFailure, getAdSaleCheckoutAttempt, isAdSaleCheckoutUncertain, markAdSaleCheckoutUncertain } from "@/lib/features/growth/ad-sale-checkout-attempt";
import { saveAdSaleAttempt, untoldAdSaleAttempts } from "@/lib/features/growth/ad-sale-sent-attempts";
import { ApiStreamError } from "@/lib/http/api-progress";
import { TestI18nProvider } from "@/test/render-with-i18n";
import { useCheckoutAttempt } from "./use-checkout-attempt";

const { findCheckoutAttempt, push, pushToast } = vi.hoisted(() => ({ findCheckoutAttempt: vi.fn(), push: vi.fn(), pushToast: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => "/ad-sales/sales" }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast }) }));
vi.mock("@/lib/api", () => ({ telegramAdSalesApi: { findCheckoutAttempt } }));

const at = "2026-06-15T14:00:00.000Z";
const sale = (more: object = {}) => ({ advertiserName: "Client", placements: [], ...more }) as never;
const withPost = sale({ placements: [{ channelId: "c1", scheduledAt: at, managedPostDraft: { text: "Ad" } }] });
const none = { recorded: false, saleId: null };
const found = (postReady = true) => ({ recorded: true, saleId: "sale-1", placements: [{ channelId: "c1", scheduledAt: at, postReady }] });
const refusal = (code: string) => Object.assign(new Error("Refused"), { code });
const keys: string[] = [];
/** What the request does: it marks the attempt before it leaves and a lost answer keeps the mark. */
const sending = (outcome: () => unknown) => vi.fn(async (payload: { rejectReplay?: boolean }) => {
  void payload;
  keys.push(markAdSaleCheckoutUncertain().key);
  return await outcome() as never;
});
const lost = () => { throw new Error("Failed to fetch"); };
const mount = (onSubmit: ReturnType<typeof sending>, draftIds = ["draft-1"], savedDraftId?: string) => {
  const { result, unmount } = renderHook(() => useCheckoutAttempt({ open: true, onSubmit: onSubmit as never }), { wrapper: TestI18nProvider });
  result.current.formRef.current = { draftIds, savedDraftId, contact: "@client" };
  return { get current() { return result.current; }, unmount };
};
const press = (result: ReturnType<typeof mount>, payload = sale()) => act(async () => { await result.current.onSubmit(payload); });
const refused = (result: ReturnType<typeof mount>, reason: string | RegExp, payload = sale()) =>
  act(async () => { await expect(result.current.onSubmit(payload)).rejects.toThrow(reason); });

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); keys.length = 0;
  localStorage.setItem("selected-workspace-id", "workspace-1");
  findCheckoutAttempt.mockReset().mockResolvedValue(none); push.mockReset(); pushToast.mockReset();
});

it("opens the deal that was recorded although its answer was lost, and another sale gets a key of its own", async () => {
  const send = sending(lost), result = mount(send);
  findCheckoutAttempt.mockResolvedValueOnce(none).mockResolvedValue(found());
  await press(result);
  expect(findCheckoutAttempt).toHaveBeenCalledWith(keys[0], "workspace-1");
  expect(push).toHaveBeenCalledWith("/ad-sales/sales?saleId=sale-1");
  expect(pushToast.mock.calls).toEqual([["The deal is recorded.", "success"]]);
  expect(isAdSaleCheckoutUncertain()).toBe(false);
  findCheckoutAttempt.mockResolvedValue(none);
  result.current.formRef.current.draftIds = ["draft-2"];
  await refused(result, "no deal yet");
  expect(keys[1]).not.toBe(keys[0]);
});

it("repeats the same sale under the same key, and lets the server refuse it once it was changed", async () => {
  let answers = false;
  const send = sending(() => answers ? { sale: { id: "sale-1" } } : lost()), result = mount(send);
  await refused(result, "the server has no deal yet");
  await refused(result, "the server has no deal yet");
  answers = true;
  await press(result, sale({ assignedMemberId: "member-2" }));
  expect(new Set(keys).size).toBe(1);
  expect(send.mock.calls.map(([payload]) => payload.rejectReplay)).toEqual([true, undefined, true]);
});

it("shows the reason of a refusal that came inside the answer or before it, and does not hold the form", async () => {
  for (const error of [refusal("BAD_REQUEST"), new ApiStreamError("Refused", { status: 400 })]) {
    const result = mount(sending(() => { throw error; }));
    await refused(result, "Refused");
    expect(result.current.sentContact(["draft-1"], undefined)).toBeUndefined();
    result.unmount();
  }
  expect(isAdSaleCheckoutUncertain()).toBe(false);
});

it("sends nothing while the server cannot say what became of the first try", async () => {
  let answers = false;
  const send = sending(() => answers ? { sale: { id: "sale-1" } } : lost()), result = mount(send);
  findCheckoutAttempt.mockRejectedValue(new Error("Network Error"));
  await refused(result, "The server did not answer");
  await refused(result, "The server did not answer");
  expect(send).toHaveBeenCalledOnce();
  findCheckoutAttempt.mockResolvedValue(found());
  // The deal is there: the same request goes to the server, which says whether it is this one.
  await refused(result, "The server did not answer");
  answers = true;
  await press(result);
  expect(send).toHaveBeenCalledTimes(3);
  expect(new Set(keys).size).toBe(1);
});

it.each([["its reason", () => { throw new AdSalePostFailure("1 failed", "The bot is not an admin"); }, "(The bot is not an admin)"], ["a lost answer", lost, "its post is not scheduled. Press"]])(
  "says that the post is missing with %s, and the next press sends the same sale to finish it", async (_, outcome, reason) => {
    const send = sending(outcome), result = mount(send);
    findCheckoutAttempt.mockResolvedValueOnce(none).mockResolvedValue(found(false));
    await refused(result, reason, withPost);
    expect(result.current.recorded).toMatchObject([{ kind: "noPost", saleId: "sale-1" }]);
    expect(pushToast).not.toHaveBeenCalled();
    await refused(result, reason, withPost);
    expect(send.mock.calls[1][0].rejectReplay).toBeUndefined();
    expect(new Set(keys).size).toBe(1);
  });

it("keeps the key after the server refused other answers, until the seller says it is another sale", async () => {
  const send = sending(() => { throw refusal(AD_SALE_CHECKOUT_KEY_USED); }), result = mount(send);
  // Another device records the same saved draft right after this one asked: only the server's refusal tells.
  findCheckoutAttempt.mockResolvedValueOnce(none).mockResolvedValue(found());
  result.current.formRef.current.savedDraftId = "saved-1";
  await waitFor(() => expect(untoldAdSaleAttempts("workspace-1")).toEqual([]));
  for (let count = 0; count < 3; count++) await refused(result, "already recorded with the earlier answers");
  expect(new Set(keys)).toEqual(new Set(["draft-saved-1"]));
  expect(result.current.recorded).toMatchObject([{ kind: "changed", saleId: "sale-1" }]);
  act(() => result.current.startAnother());
  expect(result.current.recorded).toEqual([]);
  findCheckoutAttempt.mockResolvedValue(none);
  await refused(result, "Refused");
  expect(keys.at(-1)).not.toBe("draft-saved-1");
});

const published = (telegramPostId: string) => sale({ placements: [{ channelId: "c1", scheduledAt: at, telegramPostId }] });
it.each([undefined, "saved-1"])("retries a saved deal with a newly selected post under the same key (draft %s)", async (savedDraftId) => {
  let first = true;
  const send = sending(() => { if (first) { first = false; return lost(); } throw refusal(AD_SALE_SAVED_WITHOUT_THIS_POST); });
  const result = mount(send, ["draft-1"], savedDraftId);
  findCheckoutAttempt.mockResolvedValueOnce(none).mockRejectedValueOnce(new Error("Network Error")).mockResolvedValue(found(false));
  const without = sale({ placements: [{ channelId: "c1", scheduledAt: at, telegramPostId: null, managedPostDraft: null, postPlan: "LATER" }] });
  const selected = sale({ placements: [{ channelId: "c1", scheduledAt: at, telegramPostId: "post-1", managedPostDraft: null, postPlan: undefined }] });
  await refused(result, "The server did not answer", without);
  await refused(result, "Refused", selected);
  await refused(result, "Refused", selected);
  expect(send).toHaveBeenCalledTimes(3);
  expect(send.mock.calls[1][0].rejectReplay).toBeUndefined();
  expect(new Set(keys).size).toBe(1);
  expect(result.current.recorded).toMatchObject([{ kind: "noPost", saleId: "sale-1" }]);
});
it("keeps retrying after the answer to the added-post retry is lost", async () => {
  let count = 0;
  const send = sending(() => { if (++count < 3) return lost(); throw refusal(AD_SALE_SAVED_WITHOUT_THIS_POST); });
  const result = mount(send);
  findCheckoutAttempt.mockResolvedValueOnce(none).mockRejectedValueOnce(new Error("Network Error")).mockResolvedValue(found(false));
  const without = sale({ placements: [{ channelId: "c1", scheduledAt: at, telegramPostId: null, managedPostDraft: null, postPlan: "LATER" }] });
  const selected = sale({ placements: [{ channelId: "c1", scheduledAt: at, telegramPostId: "post-1", managedPostDraft: null, postPlan: undefined }] });
  await refused(result, "The server did not answer", without);
  await refused(result, "The server did not answer", selected);
  await refused(result, "Refused", selected);
  expect(new Set(keys).size).toBe(1);
});
it("does not claim a shared draft's deal as its own when a post retry succeeds", async () => {
  let first = true;
  const send = sending(() => { if (first) { first = false; return lost(); } return { sale: { id: "sale-1" } }; });
  const result = mount(send, ["draft-1"], "saved-1");
  findCheckoutAttempt.mockResolvedValueOnce(none).mockRejectedValueOnce(new Error("Network Error")).mockResolvedValue(found(false));
  const without = sale({ placements: [{ channelId: "c1", scheduledAt: at, telegramPostId: null, managedPostDraft: null, postPlan: "LATER" }] });
  const selected = sale({ placements: [{ channelId: "c1", scheduledAt: at, telegramPostId: "post-1", managedPostDraft: null, postPlan: undefined }] });
  await refused(result, "The server did not answer", without);
  await refused(result, "already recorded with the earlier answers", selected);
  expect(send).toHaveBeenCalledTimes(2);
  expect([pushToast.mock.calls, push.mock.calls]).toEqual([[], []]);
});
it.each([["inside the answer", refusal(AD_SALE_SAVED_WITHOUT_THIS_POST)], ["before it", new ApiStreamError("Refused", { status: 409, code: AD_SALE_SAVED_WITHOUT_THIS_POST })]])(
  "does not call the sale done when its deal has lost the post, refused %s", async (_, error) => {
    let recorded = false;
    const send = sending(() => { if (recorded) throw error; recorded = true; return lost(); }), result = mount(send);
    findCheckoutAttempt.mockResolvedValueOnce(none).mockRejectedValueOnce(new Error("Network Error")).mockResolvedValue(found(false));
    await refused(result, "The server did not answer", published("post-1"));
    for (let press = 0; press < 2; press++) await refused(result, "Refused", published("post-1"));
    expect(result.current.recorded).toMatchObject([{ kind: "noPost", saleId: "sale-1" }]);
    expect([pushToast.mock.calls, push.mock.calls]).toEqual([[], []]);
    expect(new Set(keys).size).toBe(1);
  });

it("says that the deal has the earlier answers when another post was chosen after a lost answer", async () => {
  const send = sending(lost), result = mount(send);
  findCheckoutAttempt.mockResolvedValueOnce(none).mockRejectedValueOnce(new Error("Network Error")).mockResolvedValue(found(false));
  await refused(result, "The server did not answer", published("post-1"));
  await refused(result, "already recorded with the earlier answers", published("post-2"));
  expect(send).toHaveBeenCalledOnce();
  expect(result.current.recorded).toMatchObject([{ kind: "changed", saleId: "sale-1" }]);
  expect([pushToast.mock.calls, push.mock.calls]).toEqual([[], []]);
});

it("does not name a deal that the member may not open", async () => {
  const result = mount(sending(lost));
  findCheckoutAttempt.mockResolvedValueOnce(none).mockResolvedValue({ ...found(), saleId: null });
  await press(result);
  expect(push).not.toHaveBeenCalled();
  expect(pushToast).toHaveBeenCalledWith("The deal is recorded.", "success");
});

const earlier = { key: "key-1", draftIds: ["draft-1"], sent: "x", posts: [`c1 ${at}`], at: Date.now() };
it.each([[true, "earlier"], [false, "earlierNoPost"]])("tells once about an earlier attempt when the window opens; its post is ready: %s", async (ready, kind) => {
  saveAdSaleAttempt(earlier, "workspace-1");
  findCheckoutAttempt.mockResolvedValue(found(ready));
  const result = mount(sending(lost));
  await waitFor(() => expect(result.current.recorded).toMatchObject([{ kind, saleId: "sale-1" }]));
  expect(untoldAdSaleAttempts("workspace-1")).toEqual([]);
  expect(push).not.toHaveBeenCalled();
});

it.each(["closed", "in another workspace"])("drops the answer about an earlier attempt when the window is %s", async how => {
  saveAdSaleAttempt(earlier, "workspace-1");
  let answer: (value: unknown) => void = () => undefined;
  findCheckoutAttempt.mockReturnValue(new Promise(resolve => { answer = resolve; }));
  const result = mount(sending(lost));
  if (how === "closed") result.unmount(); else localStorage.setItem("selected-workspace-id", "workspace-2");
  await act(async () => { answer(found()); await Promise.resolve(); });
  expect(result.current.recorded).toEqual([]);
  expect(untoldAdSaleAttempts("workspace-1")).toHaveLength(1);
});

it("does not make a second deal of a sale the classic window left without an answer", async () => {
  const key = getAdSaleCheckoutAttempt();
  markAdSaleCheckoutUncertain();
  findCheckoutAttempt.mockRejectedValueOnce(new Error("Network Error")).mockResolvedValue(found());
  const send = sending(lost), result = mount(send);
  await refused(result, "already recorded with the earlier answers");
  expect(findCheckoutAttempt).toHaveBeenLastCalledWith(key, "workspace-1");
  expect(send).not.toHaveBeenCalled();
});

const draftKept = (result: ReturnType<typeof mount>) => waitFor(() => expect(result.current.recorded.map(deal => deal.kind)).toEqual(["earlierChanged"]));
const absent = () => Object.assign(new Error("Not Found"), { response: { status: 404 } });

it.each([["the seller", sale({ assignedMemberId: "edited" })], ["the origin", sale({ origin: "REPEAT" })],
  ["the post", sale({ placements: [{ channelId: "c1", scheduledAt: at, managedPostDraft: { text: "Edited" } }] })], ["nothing", sale()]])(
  "does not take the deal another device recorded for this form's own when %s was changed here", async (_, payload) => {
    // The server does not compare these answers: it would say "yes" with the deal of the other device.
    findCheckoutAttempt.mockResolvedValue(found());
    const send = sending(() => ({ sale: { id: "sale-1" } })), result = mount(send, ["draft-b"], "saved-1");
    for (let count = 0; count < 2; count++) await refused(result, "already recorded with the earlier answers", payload);
    expect(send).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(result.current.recorded).toMatchObject([{ kind: "changed", saleId: "sale-1" }]);
    act(() => { result.current.startAnother(); });
    findCheckoutAttempt.mockResolvedValue(none);
    await press(result, payload);
    expect(send).toHaveBeenCalledOnce();
    expect(keys[0]).not.toBe("draft-saved-1");
  });

it("does not send a draft shared with other devices while the server cannot say whether they recorded it", async () => {
  findCheckoutAttempt.mockRejectedValue(new Error("Network Error"));
  const send = sending(() => ({ sale: { id: "sale-1" } })), result = mount(send, ["draft-b"], "saved-1");
  await refused(result, "The server did not answer");
  expect(send).not.toHaveBeenCalled();
  findCheckoutAttempt.mockResolvedValue(none);
  await press(result);
  expect(send.mock.calls.map(([payload]) => payload.rejectReplay)).toEqual([true]);
});

it("keeps the draft when the deal could not be asked about and the answer was lost", async () => {
  findCheckoutAttempt.mockRejectedValue(new Error("Network Error"));
  const first = mount(sending(lost), ["draft-b"]);
  await refused(first, /./);
  first.unmount();
  findCheckoutAttempt.mockReset().mockResolvedValue(found());
  await draftKept(mount(sending(lost), []));
});

it("sends the first sale to an API that has no lookup yet without what it does not know", async () => {
  findCheckoutAttempt.mockRejectedValue(absent());
  const send = sending(() => ({ sale: { id: "sale-1" } })), result = mount(send);
  await press(result);
  expect(send.mock.calls[0][0]).not.toHaveProperty("rejectReplay");
});

it("lets an older API compare the retry of a lost answer", async () => {
  findCheckoutAttempt.mockRejectedValue(absent());
  let answers = false;
  const send = sending(() => answers ? { sale: { id: "sale-1" } } : lost()), result = mount(send);
  await refused(result, "Failed to fetch");
  answers = true;
  await press(result);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][0]).not.toHaveProperty("rejectReplay");
});

it("asks about every earlier attempt, not only the latest ones", async () => {
  for (const n of [1, 2, 3, 4, 5]) saveAdSaleAttempt({ key: `draft-${n}`, draftIds: [`${n}`], sent: "x", at: Date.now() }, "workspace-1");
  findCheckoutAttempt.mockImplementation(async (key: string) => key === "draft-1" ? found() : none);
  const result = mount(sending(lost), []);
  await waitFor(() => expect(result.current.recorded.map(deal => deal.attempt.key)).toEqual(["draft-1"]));
});

// #9888: what is not in the fingerprint would go out changed as if it were the same sale.
it("sends a sale paid later again under the same key, and tells a changed account or kind of payment apart", async () => {
  const later = (more: object = {}) => sale({ financeSkipped: false, paymentLater: true, accountId: "account-1", chosenAccountId: "account-1", paymentAmount: 400, ...more });
  const send = sending(lost), result = mount(send);
  await refused(result, "the server has no deal yet", later());
  // The chosen account could not be sent this time: the answer is still the same.
  await refused(result, "the server has no deal yet", later({ accountId: undefined }));
  expect(send.mock.calls.map(([payload]) => payload.rejectReplay)).toEqual([true, undefined]);
  await refused(result, "the server has no deal yet", later({ accountId: undefined, chosenAccountId: undefined }));
  expect(send.mock.calls[2][0].rejectReplay).toBe(true);
  expect(new Set(keys).size).toBe(1);
  result.unmount();
  for (const changed of [later({ accountId: "account-2", chosenAccountId: "account-2" }), later({ paymentLater: undefined, chosenAccountId: undefined }), later({ paymentLater: undefined, chosenAccountId: undefined, financeSkipped: true })]) {
    const other = mount(send, [`draft-${keys.length}`]);
    await refused(other, "the server has no deal yet", later());
    await refused(other, "the server has no deal yet", changed);
    expect(send.mock.lastCall?.[0].rejectReplay).toBe(true);
    expect(keys.at(-1)).toBe(keys.at(-2));
    other.unmount();
  }
});
