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
  // Another workspace has keys of its own on the server.
  expect(findAdSaleAttempt(["draft-1"], "workspace-2")).toBeUndefined();
});

it("gives a draft the same key before anything is written and after its record is forgotten", () => {
  vi.useFakeTimers({ now: new Date("2026-06-15T10:00:00Z") });
  // Two tabs that both read before either of them writes.
  const [one, two] = [adSaleAttemptOf(["local-1"], undefined, ws), adSaleAttemptOf(["local-1"], undefined, ws)];
  expect(two.key).toBe(one.key);
  saveAdSaleAttempt({ ...one, sent: "x" }, ws);
  vi.advanceTimersByTime(15 * day);
  expect(findAdSaleAttempt(["local-1"], ws)).toBeUndefined();
  expect(adSaleAttemptOf(["local-1"], undefined, ws).key).toBe(one.key);
});

it("keeps the key a saved draft brought from another device", () => {
  expect(adSaleAttemptOf(["local-9"], "saved-1", ws, "draft-local-1").key).toBe("draft-local-1");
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

it("knows a form by its own key, not by a draft that another sale was saved over", () => {
  saveAdSaleAttempt({ key: "key-b", draftIds: ["local-b", "saved-1"], sent: "b", contact: "@b", at: Date.now() }, ws);
  expect(findAdSaleAttempt(["saved-1"], ws, "key-a")).toBeUndefined();
  const own = adSaleAttemptOf(["saved-1"], "saved-1", ws, "key-a");
  expect(own).toMatchObject({ key: "key-a" });
  expect(own.sent).toBeUndefined();
  // The draft belongs to the latest one sent, and the other form still finds what it has sent.
  saveAdSaleAttempt({ ...own, sent: "a" }, ws);
  expect(adSaleAttemptOf(["saved-1"], "saved-1", ws, "key-b")).toMatchObject({ key: "key-b", sent: "b" });
});
