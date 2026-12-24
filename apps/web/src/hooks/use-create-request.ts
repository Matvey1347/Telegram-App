"use client";

import { useEffect, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";

/** `?create-new=<kind>` values that open an existing "new …" window on its own page. */
export type CreateKind = "sale" | "purchase" | "mutual-promotion" | "own-channels" | "post" | "expense" | "income" | "transfer";
export const CREATE_PARAM = "create-new";

/**
 * Opens the page's create window when the address asks for it, then drops the parameter so
 * a reload does not reopen the window and the same link works again. `ready` delays the
 * opening until the page can show the window.
 */
export function useCreateRequest(kinds: readonly CreateKind[], open: (kind: CreateKind) => void, ready = true) {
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
    params.delete(CREATE_PARAM);
    const path = window.location.pathname;
    replace(params.size ? `${path}?${params}` : path, { scroll: false });
    openWindow(kind);
  }, [kind]);
}
