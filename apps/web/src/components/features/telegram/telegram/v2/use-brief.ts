"use client";

import { useEffect, useState } from "react";

/** «Brief» or detailed cards of a list, remembered in this browser. */
export function useBrief(list: "channels" | "networks") {
  const key = `v2:${list}:brief`;
  const [brief, setBrief] = useState(false);
  // Read after the first render: the server does not know the choice.
  useEffect(() => {
    try { setBrief(window.localStorage.getItem(key) === "1"); } catch { /* storage may be blocked */ }
  }, [key]);
  const toggle = () => {
    setBrief(!brief);
    try { window.localStorage.setItem(key, brief ? "0" : "1"); } catch { /* storage may be blocked */ }
  };
  return [brief, toggle] as const;
}
