"use client";

import { useEffect, useRef, useState } from "react";
import type { ChatAttachment } from "./types";

const MAX_ACTIVE_PREVIEWS = 2;
let active = 0;
const queue = new Set<() => void>();

function drain() {
  while (active < MAX_ACTIVE_PREVIEWS && queue.size) {
    const next = queue.values().next().value!;
    queue.delete(next);
    next();
  }
}

/** Only visible, explicitly opted-in images use the adapter's authorized download. */
export function useVisibleImagePreview(attachment: ChatAttachment) {
  const element = useRef<HTMLDivElement>(null);
  const load = useRef(attachment.load);
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => { load.current = attachment.load; }, [attachment.load]);
  useEffect(() => {
    const target = element.current;
    if (!attachment.previewOnScroll || !target || !load.current || typeof IntersectionObserver === "undefined") return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    const start = () => {
      if (controller.signal.aborted) return;
      const download = load.current;
      if (!download) return;
      active++;
      void download(controller.signal).then((blob) => {
        if (controller.signal.aborted || !blob.type.startsWith("image/")) return;
        objectUrl = URL.createObjectURL(blob);
        setPreview(objectUrl);
      }).catch(() => {
        // The attachment's explicit Open action remains available after failure.
      }).finally(() => {
        active--;
        drain();
      });
    };
    const launch = () => {
      visible.disconnect();
      start();
    };
    const visible = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) {
        queue.add(launch);
        drain();
      } else queue.delete(launch);
    });
    visible.observe(target);
    return () => {
      visible.disconnect();
      queue.delete(launch);
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [attachment.id, attachment.previewOnScroll]);
  return { element, preview };
}
