"use client";

import dynamic from "next/dynamic";
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import type { CreateKind, CreateSlot } from "@/hooks/use-create-request";

/** Windows the "＋" menu opens over the page the person is on. A post is not one: its editor is a page. */
export const IN_PLACE_KINDS: readonly CreateKind[] = ["sale", "pay-leads", "mutual-promotion", "own-channels", "finance"];

/** `opener` is the control the menu was opened from; focus goes back to it when the window closes. */
type OpenCreateWindow = (kind: CreateKind, slot?: CreateSlot | null, opener?: HTMLElement | null) => void;
type Request = { kind: CreateKind; slot: CreateSlot | null; pathname: string; opener: HTMLElement | null };

const CreateWindowContext = createContext<OpenCreateWindow | null>(null);

// The windows and everything they import are fetched only by the first press.
const CreateWindows = dynamic(() => import("./create-windows").then((module) => module.CreateWindows), { ssr: false });

/** Opens a create window over the current page. Absent outside the v2 shell: there the rows stay links. */
export function useCreateWindow() {
  return useContext(CreateWindowContext);
}

/** Holds the one create window of the v2 shell. The address and the scroll of the page under it never change. */
export function CreateWindowHost({ pathname, children }: { pathname: string; children: ReactNode }) {
  const [request, setRequest] = useState<Request | null>(null);
  // Leaving the page (a link, the browser's Back) closes the window, as when it lived on its own page.
  const shown = request?.pathname === pathname ? request : null;
  // A second press while a window is open changes nothing: one window at a time.
  const open = useCallback<OpenCreateWindow>((kind, slot = null, opener = null) => {
    setRequest((current) => current?.pathname === pathname ? current : { kind, slot, pathname, opener });
  }, [pathname]);
  const close = () => {
    setRequest(null);
    // After the window and its own dialogs have left the screen: they each try to restore focus, to controls that are gone.
    const opener = shown?.opener;
    setTimeout(() => { if (opener?.isConnected && !document.querySelector("dialog[open]")) opener.focus({ preventScroll: true }); });
  };
  return (
    <CreateWindowContext.Provider value={open}>
      {children}
      {shown && <CreateWindows kind={shown.kind} slot={shown.slot} onClose={close} />}
    </CreateWindowContext.Provider>
  );
}
