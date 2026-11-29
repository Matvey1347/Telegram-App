import { useLayoutEffect, useState, type CSSProperties, type RefObject } from "react";
import { overlayPortalHost } from "@/components/ui/overlay-portal-host";

export type IconPickerAnchor = {
  bounds: Pick<DOMRectReadOnly, "left" | "top" | "bottom">;
  element: HTMLElement | null;
};

export function useIconPickerPosition(
  open: boolean,
  trigger: RefObject<HTMLButtonElement | null>,
  anchor?: IconPickerAnchor,
) {
  const [placement, setPlacement] = useState<{ style: CSSProperties; host: HTMLElement }>();
  useLayoutEffect(() => {
    if (!open) return;
    const viewport = window.visualViewport;
    const host = overlayPortalHost(anchor?.element ?? trigger.current);
    const updatePosition = () => {
      const rect = anchor?.bounds ?? trigger.current?.getBoundingClientRect();
      if (!rect) return;
      const margin = anchor ? 8 : 16;
      const viewportLeft = viewport?.offsetLeft ?? 0;
      const viewportTop = viewport?.offsetTop ?? 0;
      const viewportWidth = viewport?.width ?? window.innerWidth;
      const viewportHeight = viewport?.height ?? window.innerHeight;
      const width = Math.min(360, Math.max(0, viewportWidth - margin * 2));
      const height = Math.min(480, Math.max(0, viewportHeight - margin * 2));
      const above = rect.top - viewportTop;
      const below = viewportTop + viewportHeight - rect.bottom;
      const up = below < height && above > below;
      const preferredTop = up ? rect.top - height - 8 : rect.bottom + 8;
      setPlacement({
        host,
        style: {
          position: "fixed",
          top: Math.max(viewportTop + margin, Math.min(preferredTop, viewportTop + viewportHeight - height - margin)),
          left: Math.max(viewportLeft + margin, Math.min(rect.left, viewportLeft + viewportWidth - width - margin)),
          width,
          maxHeight: height,
        },
      });
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    if (!anchor) window.addEventListener("scroll", updatePosition, true);
    viewport?.addEventListener("resize", updatePosition);
    viewport?.addEventListener("scroll", updatePosition);
    return () => {
      window.removeEventListener("resize", updatePosition);
      if (!anchor) window.removeEventListener("scroll", updatePosition, true);
      viewport?.removeEventListener("resize", updatePosition);
      viewport?.removeEventListener("scroll", updatePosition);
    };
  }, [open, trigger, anchor]);
  return placement;
}
