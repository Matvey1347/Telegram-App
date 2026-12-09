import { AxiosError, AxiosHeaders } from "axios";
import { describe, expect, it } from "vitest";
import { CROSS_PROMOTION_MOVE_NEEDS_REPLACEMENT } from "@telegram-system/shared";
import { isMoveNeedsReplacement } from "./cross-promotion-plans-api";

const apiError = (code: string) =>
  new AxiosError("Bad Request", "ERR_BAD_REQUEST", undefined, undefined, {
    status: 400,
    statusText: "Bad Request",
    headers: {},
    config: { headers: new AxiosHeaders() },
    data: { code, message: "Needs replacement" },
  });

describe("isMoveNeedsReplacement", () => {
  it("falls back to a full save only for the server's replacement answer", () => {
    expect(isMoveNeedsReplacement(apiError(CROSS_PROMOTION_MOVE_NEEDS_REPLACEMENT))).toBe(true);
    expect(isMoveNeedsReplacement(apiError("TELEGRAM_POST_PUBLISH_FAILED"))).toBe(false);
    expect(isMoveNeedsReplacement(new Error("network"))).toBe(false);
  });
});
