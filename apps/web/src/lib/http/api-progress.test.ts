import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchApiStreamMock = vi.hoisted(() => vi.fn());

vi.mock("./production-confirmation", () => ({
  fetchApiStream: fetchApiStreamMock,
}));
vi.mock("./api-client", () => ({
  apiBaseUrl: "http://api.test",
  beginApiRequest: () => "correlation-test",
}));

import { ApiStreamError, isAnsweredRefusal, streamProgressAction } from "./api-progress";

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function ndjsonResponse(lines: unknown[]) {
  const text = lines.map((line) => `${JSON.stringify(line)}\n`).join("");
  return new Response(text, {
    status: 200,
    headers: { "Content-Type": "application/x-ndjson" },
  });
}

async function runAction() {
  return streamProgressAction("/actions/run", { id: "x" }, () => undefined);
}

describe("streamProgressAction non-200 responses before the stream starts", () => {
  beforeEach(() => {
    fetchApiStreamMock.mockReset();
  });

  type ErrorBody = {
    statusCode: number;
    message: string;
    code: string;
    details?: string;
    correlationId?: string;
  };

  it.each<[number, ErrorBody]>([
    [
      409,
      {
        statusCode: 409,
        message: "Another job is already running for this subject.",
        code: "WORKSPACE_JOB_SUBJECT_BUSY",
        details: "Wait for the running job to finish and try again.",
        correlationId: "server-409",
      },
    ],
    [
      400,
      {
        statusCode: 400,
        message: "Choose at least one channel.",
        code: "VALIDATION_FAILED",
      },
    ],
    [
      500,
      {
        statusCode: 500,
        message: "The server could not complete this action.",
        code: "INTERNAL",
        correlationId: "server-500",
      },
    ],
  ])("surfaces the message and code for HTTP %i", async (status, body) => {
    fetchApiStreamMock.mockResolvedValue(jsonResponse(status, body));

    const error = await runAction().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiStreamError);
    const typed = error as ApiStreamError;
    expect(typed.message).toBe(body.message);
    expect(typed.code).toBe(body.code);
    expect(typed.status).toBe(status);
    expect(typed.correlationId).toBe(body.correlationId);
    expect(typed.details).toBe(body.details);
  });

  it("does not expose the raw JSON body as the message", async () => {
    fetchApiStreamMock.mockResolvedValue(
      jsonResponse(409, {
        message: "Busy.",
        code: "WORKSPACE_JOB_SUBJECT_BUSY",
      }),
    );

    const error = (await runAction().catch((caught: unknown) => caught)) as Error;

    expect(error.message).toBe("Busy.");
    expect(error.message).not.toContain("{");
  });

  it("falls back to the plain body text when the error is not JSON", async () => {
    fetchApiStreamMock.mockResolvedValue(
      new Response("Gateway unavailable", { status: 502 }),
    );

    const error = (await runAction().catch((caught: unknown) => caught)) as ApiStreamError;

    expect(error.message).toBe("Gateway unavailable");
    expect(error.status).toBe(502);
    expect(error.code).toBeUndefined();
  });

  it("uses a status message when the error body is empty", async () => {
    fetchApiStreamMock.mockResolvedValue(new Response("", { status: 503 }));

    const error = (await runAction().catch((caught: unknown) => caught)) as ApiStreamError;

    expect(error.message).toBe("Request failed with status 503");
    expect(error.status).toBe(503);
  });
});

describe("streamProgressAction successful and mid-stream behaviour", () => {
  beforeEach(() => {
    fetchApiStreamMock.mockReset();
  });

  it("resolves with the completed result and reports progress", async () => {
    fetchApiStreamMock.mockResolvedValue(
      ndjsonResponse([
        { type: "progress", item: { message: "one" }, current: 1, total: 2 },
        { type: "heartbeat" },
        { type: "complete", result: { ok: true } },
      ]),
    );
    const progress: number[] = [];

    const result = await streamProgressAction<{ ok: boolean }>(
      "/actions/run",
      {},
      (_item, current) => progress.push(current),
    );

    expect(result).toEqual({ ok: true });
    expect(progress).toEqual([1]);
  });

  it("keeps the mid-stream error event message and correlation id", async () => {
    fetchApiStreamMock.mockResolvedValue(
      ndjsonResponse([
        {
          type: "error",
          message: "Step failed midway.",
          correlationId: "stream-cid",
        },
      ]),
    );

    const error = (await runAction().catch((caught: unknown) => caught)) as Error & {
      correlationId?: string;
    };

    expect(error.message).toBe("Step failed midway.");
    expect(error.correlationId).toBe("stream-cid");
    expect(isAnsweredRefusal(error)).toBe(true);
    expect(isAnsweredRefusal(new ApiStreamError("Gateway unavailable", { status: 502 }))).toBe(false);
    expect(isAnsweredRefusal(new TypeError("Failed to fetch"))).toBe(false);
  });

  it("preserves a refusal status in a stream error", async () => {
    fetchApiStreamMock.mockResolvedValue(ndjsonResponse([{ type: "error", status: 400, code: "INVALID", message: "Invalid" }]));
    const error = await runAction().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiStreamError);
    expect((error as ApiStreamError).status).toBe(400);
  });

  it("reports progress before an error so a caller can preserve an uncertain result", async () => {
    fetchApiStreamMock.mockResolvedValue(ndjsonResponse([
      { type: "progress", item: { message: "Saved" }, current: 1, total: 2 },
      { type: "error", status: 400, code: "INVALID", message: "Invalid", params: { field: "post" } },
    ]));
    const error = (await runAction().catch((caught: unknown) => caught)) as ApiStreamError;
    expect(error.afterProgress).toBe(true);
    expect(error.params).toEqual({ field: "post" });
  });

  it("retains the answered marker for a server error sent inside the stream", async () => {
    fetchApiStreamMock.mockResolvedValue(ndjsonResponse([{ type: "error", status: 500, code: "FAILED", message: "Failed" }]));
    const error = await runAction().catch((caught: unknown) => caught);
    expect(isAnsweredRefusal(error)).toBe(true);
  });
});
