import type { CrmRealtimeEvent } from "@telegram-system/shared";
import { api } from "@/lib/api";

export type CrmEventStreamOptions = {
  signal: AbortSignal;
  onEvent: (event: CrmRealtimeEvent) => void;
  onOpen?: () => void;
};

export function parseCrmEventStreamChunk(
  buffered: string,
  chunk: string,
): { events: CrmRealtimeEvent[]; remainder: string } {
  const blocks = `${buffered}${chunk}`.replace(/\r\n/g, "\n").split("\n\n");
  const remainder = blocks.pop() ?? "";
  const events: CrmRealtimeEvent[] = [];
  for (const block of blocks) {
    const data = block
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (!data) continue;
    try {
      events.push(JSON.parse(data) as CrmRealtimeEvent);
    } catch {
      // Ignore an invalid server event while keeping the stream alive.
    }
  }
  return { events, remainder };
}

export async function fetchCrmEventStream({
  signal,
  onEvent,
  onOpen,
}: CrmEventStreamOptions): Promise<void> {
  const workspaceId = window.localStorage.getItem("selected-workspace-id");
  const headers: Record<string, string> = { Accept: "text/event-stream" };
  if (workspaceId) headers["X-Workspace-Id"] = workspaceId;
  const baseUrl = String(api.defaults.baseURL ?? "").replace(/\/$/, "");
  const response = await fetch(`${baseUrl}/telegram-crm/events/stream`, {
    headers,
    credentials: "include",
    signal,
  });
  if (!response.ok || !response.body) {
    throw new Error(`CRM realtime connection failed (${response.status}).`);
  }
  onOpen?.();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffered = "";
  while (!signal.aborted) {
    const { value, done } = await reader.read();
    if (done) break;
    const parsed = parseCrmEventStreamChunk(
      buffered,
      decoder.decode(value, { stream: true }),
    );
    buffered = parsed.remainder;
    parsed.events.forEach(onEvent);
  }
}
