import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchCrmEventStream,
  parseCrmEventStreamChunk,
} from "./telegram-crm-event-stream";
import * as crmApi from "./telegram-crm-api";

const event = (id: number) => ({ type: "test", id }) as never;
const frame = (id: number) => `data: ${JSON.stringify(event(id))}\n\n`;

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      chunks.forEach((chunk) => controller.enqueue(encoder.encode(chunk)));
      controller.close();
    },
  });
}

describe("parseCrmEventStreamChunk", () => {
  it("keeps an incomplete frame as remainder across chunk boundaries", () => {
    const full = frame(1);
    const first = parseCrmEventStreamChunk("", full.slice(0, 10));
    expect(first.events).toEqual([]);
    const second = parseCrmEventStreamChunk(first.remainder, full.slice(10));
    expect(second.events).toEqual([event(1)]);
    expect(second.remainder).toBe("");
  });

  it("parses several frames, CRLF, and skips invalid JSON", () => {
    const raw = `${frame(1)}data: {bad\n\n${frame(2)}`.replace(/\n/g, "\r\n");
    expect(parseCrmEventStreamChunk("", raw).events).toEqual([event(1), event(2)]);
  });
});

describe("fetchCrmEventStream", () => {
  beforeEach(() => {
    window.localStorage.setItem("selected-workspace-id", "ws-1");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  it("delivers events split across chunks and signals open", async () => {
    const full = frame(1) + frame(2);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      body: streamOf([full.slice(0, 7), full.slice(7)]),
    });
    vi.stubGlobal("fetch", fetchMock);
    const onEvent = vi.fn();
    const onOpen = vi.fn();
    await fetchCrmEventStream({
      signal: new AbortController().signal,
      onEvent,
      onOpen,
    });
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onEvent.mock.calls.map((c) => c[0])).toEqual([event(1), event(2)]);
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers["X-Workspace-Id"]).toBe("ws-1");
  });

  it("throws on a failed response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 503, body: null }));
    await expect(
      fetchCrmEventStream({ signal: new AbortController().signal, onEvent: vi.fn() }),
    ).rejects.toThrow("CRM realtime connection failed (503).");
  });

  it("stops reading once aborted", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, body: streamOf([frame(1)]) }),
    );
    const controller = new AbortController();
    controller.abort();
    const onEvent = vi.fn();
    await fetchCrmEventStream({ signal: controller.signal, onEvent });
    expect(onEvent).not.toHaveBeenCalled();
  });
});

describe("telegram-crm-api re-exports", () => {
  it("keeps the previous public exports", () => {
    expect(crmApi.fetchCrmEventStream).toBe(fetchCrmEventStream);
    expect(crmApi.parseCrmEventStreamChunk).toBe(parseCrmEventStreamChunk);
  });
});
