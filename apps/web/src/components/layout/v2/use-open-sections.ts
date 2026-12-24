"use client";

import { useSyncExternalStore } from "react";

const STORAGE_KEY = "nexeloq-v2-menu-sections";
const CHANGE_EVENT = "nexeloq-v2-menu-sections";

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function read() {
  try {
    return window.localStorage.getItem(STORAGE_KEY) ?? "{}";
  } catch {
    return "{}";
  }
}

function parse(raw: string): Record<string, boolean> {
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

/** Menu sections the user opened or closed by hand. Stored, because every page mounts its own shell. */
export function useOpenSections() {
  const choices = parse(useSyncExternalStore(subscribe, read, () => "{}"));
  return {
    isOpen: (id: string, openByDefault: boolean) => choices[id] ?? openByDefault,
    setOpen: (id: string, open: boolean) => {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...parse(read()), [id]: open }));
      } catch {
        // Storage is blocked: the menu keeps its default state.
      }
      window.dispatchEvent(new Event(CHANGE_EVENT));
    },
  };
}
