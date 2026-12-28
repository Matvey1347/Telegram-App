"use client";

import { useEffect, useState } from "react";

const MINUTE = 60_000;

/** The current time, refreshed at each minute boundary while the page is visible and at once when it is shown again. */
export function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wait = () => {
      clearTimeout(timer);
      if (!document.hidden) timer = setTimeout(tick, MINUTE - (Date.now() % MINUTE));
    };
    const tick = () => { setNow(Date.now()); wait(); };
    const shown = () => { if (document.hidden) clearTimeout(timer); else tick(); };
    wait();
    document.addEventListener("visibilitychange", shown);
    return () => { clearTimeout(timer); document.removeEventListener("visibilitychange", shown); };
  }, []);
  return now;
}
