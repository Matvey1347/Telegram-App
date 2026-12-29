"use client";

import { useEffect, useState } from "react";

/** Local display measurements for troubleshooting an installed app; nothing is sent to the server. */
export function PwaMetrics() {
  const [text, setText] = useState("");
  useEffect(() => {
    const standalone = window.matchMedia?.("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (!standalone) return;
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;box-sizing:border-box;height:100dvh;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)";
    document.body.appendChild(probe);
    const update = () => {
      const style = window.getComputedStyle(probe);
      const bar = document.querySelector<HTMLElement>("[data-v2-bottom-bar]");
      setText(`innerHeight=${window.innerHeight} visualViewport=${window.visualViewport?.height ?? "n/a"} screen=${window.screen.height} safe=${style.paddingTop}/${style.paddingBottom} standalone=true clientHeight=${document.documentElement.clientHeight} offsetTop=${window.visualViewport?.offsetTop ?? 0} dvh=${probe.getBoundingClientRect().height} barBottom=${bar?.getBoundingClientRect().bottom ?? "n/a"}`);
    };
    update();
    window.addEventListener("resize", update);
    window.visualViewport?.addEventListener("resize", update);
    window.visualViewport?.addEventListener("scroll", update);
    return () => {
      window.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("scroll", update);
      probe.remove();
    };
  }, []);
  return text ? <p className="mt-4 break-all text-[10px] text-neutral-500">{text}</p> : null;
}
