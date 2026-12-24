import { describe, expect, it } from "vitest";
import { sourceHealthDescription } from "./channel-source-health-display";

describe("source collection health", () => {
  const base = {
    enabled: true,
    lastSuccessAt: null,
    ageDays: null,
    isStale: false,
    autoSyncEnabled: true,
    errorCode: null,
  };

  it("explains partial invite visibility without reporting an outage", () => {
    const health = { ...base, status: "error" as const, errorCode: "INVITE_LINKS_PARTIAL" };
    expect(sourceHealthDescription(health, false)).toMatch(/only some invite links/i);
    expect(sourceHealthDescription(health, true)).toMatch(/только часть ссылок/i);
  });

  it("does not report missing history as healthy", () => {
    expect(sourceHealthDescription(undefined, false)).toMatch(
      /no data.*status unknown/i,
    );
    expect(
      sourceHealthDescription({ ...base, status: "disabled" }, true),
    ).toMatch(/нет данных.*выключено/i);
    expect(sourceHealthDescription({ ...base, status: "ok" }, false)).toMatch(
      /no data.*status unknown/i,
    );
    expect(
      sourceHealthDescription({ ...base, status: "stale" }, false),
    ).toMatch(/no data.*status unknown/i);
  });

  it("explains a safe error code and a stale source", () => {
    expect(
      sourceHealthDescription(
        { ...base, status: "error", errorCode: "CHAT_ADMIN_REQUIRED" },
        false,
      ),
    ).toMatch(/administrator access is required/i);
    expect(
      sourceHealthDescription(
        {
          ...base,
          status: "stale",
          ageDays: 4,
          lastSuccessAt: "2026-12-01T00:00:00Z",
        },
        true,
      ),
    ).toMatch(/давно не обновлялось \(4 дня\)/i);
  });
});
