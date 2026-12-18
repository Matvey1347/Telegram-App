"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState, type PropsWithChildren, type ReactNode } from "react";

type Session = {
  workspaceId: string;
  visible: boolean;
  pending: boolean;
  close: () => void;
  run: <T>(snapshot: unknown, action: () => Promise<T>) => Promise<T>;
};
type Entry = {
  node: ReactNode;
  workspaceId: string;
  close: () => void;
  visible: boolean;
  pending: boolean;
  mounted: boolean;
  detached?: boolean;
  snapshot?: unknown;
  promise?: Promise<unknown>;
};
type Host = {
  update: (id: string, open: boolean, node: ReactNode, close: () => void) => void;
  unmount: (id: string) => void;
};
const HostContext = createContext<Host | null>(null);
const SessionContext = createContext<Session | null>(null);

export function BackgroundModalProvider({ children, onSuccess }: PropsWithChildren<{ onSuccess?: (snapshot: unknown) => void }>) {
  const [entries] = useState(() => new Map<string, Entry>());
  const [, rerender] = useState(0);
  const changed = useCallback(() => rerender((value) => value + 1), []);
  useEffect(() => {
    window.addEventListener("storage", changed);
    window.addEventListener("telegram-system:workspace-changed", changed);
    return () => { window.removeEventListener("storage", changed); window.removeEventListener("telegram-system:workspace-changed", changed); };
  }, [changed]);
  const host = useMemo<Host>(() => ({
    update(id, open, node, close) {
      const existing = entries.get(id);
      if (existing?.detached || existing?.pending) {
        existing.mounted = true;
        if (open) {
          const updated = existing.node !== node || !existing.visible;
          existing.node = node;
          existing.close = close;
          existing.visible = true;
          if (updated) changed();
        }
        return;
      }
      if (!open) {
        if (existing) { entries.delete(id); changed(); }
        return;
      }
      entries.set(id, { node, close, workspaceId: typeof window === "undefined" ? "" : localStorage.getItem("selected-workspace-id") ?? "", visible: true, pending: false, mounted: true });
      changed();
    },
    unmount(id) {
      const entry = entries.get(id);
      if (!entry) return;
      entry.mounted = false;
      if (!entry.pending) { entries.delete(id); changed(); }
    },
  }), [changed, entries]);

  return <HostContext.Provider value={host}>
    {children}
    {[...entries].map(([id, entry]) => {
      const session: Session = {
        workspaceId: entry.workspaceId,
        visible: entry.visible,
        pending: entry.pending,
        close: () => {
          if (!entry.visible) return;
          entry.visible = false;
          entry.detached = entry.pending;
          entry.close();
          if (!entry.pending) entries.delete(id);
          changed();
        },
        run: <T,>(snapshot: unknown, action: () => Promise<T>) => {
          if (entry.pending) return entry.promise as Promise<T>;
          entry.pending = true;
          entry.snapshot = snapshot;
          let operation: Promise<T>;
          try { operation = action(); } catch (error) { operation = Promise.reject(error); }
          const promise = operation.then((value) => {
            entry.pending = false;
            if (value === false) { entry.visible = true; changed(); return value; }
            if (!entry.visible) { entries.delete(id); onSuccess?.(entry.snapshot); }
            changed();
            return value;
          }, (error) => {
            entry.pending = false;
            entry.visible = true;
            changed();
            throw error;
          });
          entry.promise = promise;
          changed();
          return promise;
        },
      };
      return <SessionContext.Provider key={id} value={session}>{entry.node}</SessionContext.Provider>;
    })}
  </HostContext.Provider>;
}

export function BackgroundModalMount({ id, open, onClose, children }: PropsWithChildren<{ id: string; open: boolean; onClose: () => void }>) {
  const host = useContext(HostContext);
  useLayoutEffect(() => { host?.update(id, open, children, onClose); });
  useLayoutEffect(() => () => host?.unmount(id), [host, id]);
  return host ? null : children;
}

export function useOptionalBackgroundModal() { return useContext(SessionContext); }

export function useBackgroundModal() {
  const session = useOptionalBackgroundModal();
  if (!session) throw new Error("Background modal is not mounted");
  return session;
}
