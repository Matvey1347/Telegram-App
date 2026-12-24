import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getAdSaleCheckoutAttempt, markAdSaleCheckoutUncertain } from "./ad-sale-checkout-attempt";
import { adSaleAttemptOf, findAdSaleAttempt, fingerprint, saveAdSaleAttempt, UNKNOWN, untoldAdSaleAttempts } from "./ad-sale-sent-attempts";

const ws = "workspace-1", day = 24 * 60 * 60_000;
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); localStorage.setItem("selected-workspace-id", ws); });
afterEach(() => { vi.useRealTimers(); });

it("gives a draft one key in every tab, in its own workspace only", () => {
  const first = adSaleAttemptOf(["draft-1"], undefined, ws);
  expect(findAdSaleAttempt(["draft-1"], ws)).toBeUndefined();
  saveAdSaleAttempt({ ...first, sent: "x" }, ws);
  // Another tab has a session of its own.
  sessionStorage.clear();
  expect(adSaleAttemptOf(["draft-1", "draft-2"], undefined, ws)).toMatchObject({ key: first.key, sent: "x", draftIds: ["draft-1", "draft-2"] });
  expect(adSaleAttemptOf(["draft-3"], undefined, ws).key).not.toBe(first.key);
  expect(adSaleAttemptOf(["draft-1"], undefined, "workspace-2").key).not.toBe(first.key);
});

it("gives a draft saved on the server the same key on every device, until another sale is made of it", () => {
  expect(adSaleAttemptOf(["local-1"], "saved-1", ws).key).toBe("draft-saved-1");
  expect(adSaleAttemptOf(["local-2"], "saved-1", ws).key).toBe("draft-saved-1");
  saveAdSaleAttempt({ key: "key-2", draftIds: ["local-1"], at: Date.now() }, ws);
  expect(adSaleAttemptOf(["local-1"], "saved-1", ws).key).toBe("key-2");
});

it("takes over the attempt the classic window left without an answer", () => {
  const key = getAdSaleCheckoutAttempt(ws);
  expect(untoldAdSaleAttempts(ws)).toEqual([]);
  markAdSaleCheckoutUncertain();
  expect(untoldAdSaleAttempts(ws)).toMatchObject([{ key, sent: UNKNOWN }]);
  expect(adSaleAttemptOf(["draft-1"], "saved-1", ws)).toMatchObject({ key, sent: UNKNOWN });
});

it("tells about an attempt once, forgets old ones and survives a broken storage", () => {
  vi.useFakeTimers({ now: new Date("2026-06-15T10:00:00Z") });
  saveAdSaleAttempt({ key: "key-1", draftIds: ["draft-1"], sent: "x", at: Date.now() }, ws);
  expect(untoldAdSaleAttempts(ws)).toHaveLength(1);
  saveAdSaleAttempt({ key: "key-1", draftIds: ["draft-1"], sent: "x", told: true, at: Date.now() }, ws);
  expect(untoldAdSaleAttempts(ws)).toEqual([]);
  vi.advanceTimersByTime(13 * day);
  expect(findAdSaleAttempt(["draft-1"], ws)?.key).toBe("key-1");
  vi.advanceTimersByTime(2 * day);
  expect(findAdSaleAttempt(["draft-1"], ws)).toBeUndefined();
  localStorage.setItem(`telegram-ad-sale:sent-attempts:${ws}`, "{broken");
  expect(findAdSaleAttempt(["draft-1"], ws)).toBeUndefined();
});

it("tells changed answers from the same ones", () => {
  const form = { amount: 400, places: ["14:00"] };
  expect(fingerprint(form)).toBe(fingerprint({ ...form }));
  expect(fingerprint({ ...form, amount: 401 })).not.toBe(fingerprint(form));
});
