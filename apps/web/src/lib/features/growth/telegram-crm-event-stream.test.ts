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

describe("fetchCrmEventStream stream lifecycle", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("propagates an error raised while reading the stream", async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(frame(1)));
        controller.error(new Error("stream broke"));
      },
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, body }));
    await expect(
      fetchCrmEventStream({ signal: new AbortController().signal, onEvent: vi.fn() }),
    ).rejects.toThrow("stream broke");
  });

  it("stops delivering events when aborted while the stream is open", async () => {
    const encoder = new TextEncoder();
    const controller = new AbortController();
    let push!: (text: string) => void;
    const body = new ReadableStream<Uint8Array>({
      start(streamController) {
        push = (text) => streamController.enqueue(encoder.encode(text));
        // Like a real fetch body, an abort rejects the pending read.
        controller.signal.addEventListener("abort", () =>
          streamController.error(new DOMException("aborted", "AbortError")),
        );
      },
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, body }));
    const onEvent = vi.fn();
    const done = fetchCrmEventStream({ signal: controller.signal, onEvent });
    await vi.waitFor(() => expect(push).toBeTypeOf("function"));
    push(frame(1));
    await vi.waitFor(() => expect(onEvent).toHaveBeenCalledTimes(1));
    controller.abort();
    await expect(done).rejects.toMatchObject({ name: "AbortError" });
    expect(onEvent).toHaveBeenCalledTimes(1);
  });
});

describe("telegram-crm-api re-exports", () => {
  it("keeps the previous public exports", () => {
    expect(crmApi.fetchCrmEventStream).toBe(fetchCrmEventStream);
    expect(crmApi.parseCrmEventStreamChunk).toBe(parseCrmEventStreamChunk);
  });
});
