import { useEffect, useState, type CSSProperties, type RefObject } from "react";

export function useIconPickerPosition(
  open: boolean,
  trigger: RefObject<HTMLButtonElement | null>,
  panel: RefObject<HTMLDivElement | null>,
  dismiss: () => void,
) {
  const [style, setStyle] = useState<CSSProperties>({});
  useEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const rect = trigger.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(360, window.innerWidth - 32);
      const height = Math.min(480, window.innerHeight - 32);
      const below = window.innerHeight - rect.bottom;
      const up = below < height && rect.top > below;
      setStyle({
        position: "fixed",
        top: up ? Math.max(16, rect.top - height - 8) : Math.min(window.innerHeight - height - 16, rect.bottom + 8),
        left: Math.min(Math.max(16, rect.left), window.innerWidth - width - 16),
        width,
        maxHeight: height,
      });
    };
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !trigger.current?.contains(target)) dismiss();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && (panel.current?.contains(document.activeElement) || trigger.current === document.activeElement)) {
        event.stopPropagation();
        dismiss();
        trigger.current?.focus();
      }
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, trigger, panel, dismiss]);
  return style;
}
