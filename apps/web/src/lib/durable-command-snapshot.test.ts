import { afterEach, describe, expect, it } from "vitest";
import {
  compareAndStoreDurableCommandSnapshot,
  readDurableCommandSnapshot,
} from "./durable-command-pointer";

const key = "fixture-scoped-deal-command";
afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe("durable command snapshots", () => {
  it("persists exact command across tab closure and removes only the verified record", () => {
    const command = JSON.stringify({
      clientCommandId: "fixture",
      expectedRevision: "version-1",
    });
    compareAndStoreDurableCommandSnapshot(key, null, command);
    sessionStorage.clear();
    expect(readDurableCommandSnapshot(key)).toBe(command);
    expect(() =>
      compareAndStoreDurableCommandSnapshot(key, "old", null),
    ).toThrow();
    expect(readDurableCommandSnapshot(key)).toBe(command);
    compareAndStoreDurableCommandSnapshot(key, command, null);
    expect(readDurableCommandSnapshot(key)).toBeNull();
  });
  it("retains a legacy session record until migrated and refuses conflicting scopes", () => {
    sessionStorage.setItem(key, "legacy");
    compareAndStoreDurableCommandSnapshot(key, "legacy", "accepted");
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(localStorage.getItem(key)).toBe("accepted");
    sessionStorage.setItem(key, "different");
    expect(readDurableCommandSnapshot(key)).toBeUndefined();
    expect(() =>
      compareAndStoreDurableCommandSnapshot(key, "accepted", null),
    ).toThrow();
    expect(localStorage.getItem(key)).toBe("accepted");
  });
});
