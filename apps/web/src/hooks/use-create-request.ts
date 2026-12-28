"use client";

import { useEffect, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";

/** `?create-new=<kind>` values that open an existing "new …" window on its own page. */
export type CreateKind = "sale" | "pay-leads" | "purchase" | "mutual-promotion" | "own-channels" | "post" | "finance" | "expense" | "income" | "transfer";
export const CREATE_PARAM = "create-new";
const SLOT_PARAMS = { channelId: "create-channel", at: "create-at", day: "create-day" } as const;

/** A free place the new sale, promotion or post is meant for; `at` is an ISO instant. */
export type ExactSlot = { channelId: string; at: string };
/** What the window starts from: a free place, or only a workspace-local day with the channel and time still to choose. */
export type CreateSlot = ExactSlot | { channelId: null; day: string };

export function createSlotParams(slot: CreateSlot) {
  return new URLSearchParams(slot.channelId === null ? { [SLOT_PARAMS.day]: slot.day }
    : { [SLOT_PARAMS.channelId]: slot.channelId, [SLOT_PARAMS.at]: slot.at });
}

function readDay(params: Pick<URLSearchParams, "get">): CreateSlot | null {
  const day = params.get(SLOT_PARAMS.day) ?? "";
  const at = Date.parse(`${day}T00:00:00.000Z`);
  return Number.isFinite(at) && new Date(at).toISOString().startsWith(`${day}T`) ? { channelId: null, day } : null;
}

export function readSlot(params: Pick<URLSearchParams, "get">): ExactSlot | null {
  const channelId = params.get(SLOT_PARAMS.channelId);
  const at = Date.parse(params.get(SLOT_PARAMS.at) ?? "");
  return channelId && Number.isFinite(at) ? { channelId, at: new Date(at).toISOString() } : null;
}

/**
 * Opens the page's create window when the address asks for it, then drops its parameters so
 * a reload does not reopen the window and the same link works again. `ready` delays the
 * opening until the page can show the window.
 */
export function useCreateRequest(kinds: readonly CreateKind[], open: (kind: CreateKind, slot: CreateSlot | null) => void, ready = true) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requested = searchParams.get(CREATE_PARAM);
  const kind = ready ? kinds.find((item) => item === requested) : undefined;
  const latest = useRef({ open, router, search: "" });
  useEffect(() => {
    latest.current = { open, router, search: searchParams.toString() };
  });
  useEffect(() => {
    if (!kind) return;
    const { open: openWindow, router: { replace }, search } = latest.current;
    const params = new URLSearchParams(search);
    const slot = readSlot(params) ?? readDay(params);
    for (const name of [CREATE_PARAM, ...Object.values(SLOT_PARAMS)]) params.delete(name);
    const path = window.location.pathname;
    replace(params.size ? `${path}?${params}` : path, { scroll: false });
    openWindow(kind, slot);
  }, [kind]);
}
