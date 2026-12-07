import { beforeEach, describe, expect, it } from "vitest";
import {
  clearDurableCommandPointer,
  fingerprintCommandKey,
  persistDurableCommandPointer,
  readDurableCommandPointer,
} from "./durable-command-pointer";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe("Durable command pointers", () => {
  it("migrates the same-tab retry identity without retaining the logical key", async () => {
    const logicalKey = JSON.stringify(["workspace", "actor", "private-title"]);
    const key = await fingerprintCommandKey(logicalKey);
    const id = crypto.randomUUID();
    sessionStorage.setItem(logicalKey, id);
    expect(readDurableCommandPointer(key, logicalKey)).toBe(id);
    persistDurableCommandPointer(key, id, logicalKey);
    sessionStorage.clear();
    expect(readDurableCommandPointer(key, logicalKey)).toBe(id);
    expect(localStorage.key(0)).not.toContain("private-title");
    expect(await fingerprintCommandKey(logicalKey.replace("actor", "other-actor"))).not.toBe(key);
  });

  it("rejects competing identities and clears only an exactly confirmed pointer", () => {
    const key = "durable-operation-command:v1:test";
    const id = crypto.randomUUID();
    persistDurableCommandPointer(key, id);
    expect(() => persistDurableCommandPointer(key, "replacement")).toThrow();
    clearDurableCommandPointer(key, "replacement");
    expect(readDurableCommandPointer(key)).toBe(id);
    clearDurableCommandPointer(key, id);
    expect(readDurableCommandPointer(key)).toBeNull();
  });
});
