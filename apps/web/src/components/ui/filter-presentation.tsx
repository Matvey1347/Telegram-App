"use client";

import { useId, useState, useSyncExternalStore, type ReactNode } from "react";
import { Filter, SlidersHorizontal } from "lucide-react";
import { Button, Modal } from "@/components/ui/primitives";
import { Modal as V2Modal } from "./v2/modal";
import { useI18n } from "@/providers/i18n-provider";

const MOBILE_QUERY = "(max-width: 639px)";
function subscribeMobile(callback: () => void) {
  const media = window.matchMedia?.(MOBILE_QUERY);
  media?.addEventListener("change", callback);
  return () => media?.removeEventListener("change", callback);
}
function mobileSnapshot() {
  return window.matchMedia?.(MOBILE_QUERY).matches ?? false;
}

export function useFilterPresentation(design?: "v2") {
  const isMobile = useSyncExternalStore(subscribeMobile, mobileSnapshot, () => false);
  const [open, setOpen] = useState(false);
  const triggerId = useId();
  return { isMobile, open, setOpen, design, triggerId };
}

type Presentation = Pick<ReturnType<typeof useFilterPresentation>, "isMobile" | "open" | "setOpen"> &
  Partial<Pick<ReturnType<typeof useFilterPresentation>, "design" | "triggerId">>;

export function FilterButton({ presentation, desktopOpen, toggleDesktop, label, active = false }: {
  presentation: Presentation;
  desktopOpen?: boolean;
  toggleDesktop?: () => void;
  label?: string;
  active?: boolean;
}) {
  const { t } = useI18n();
  if (presentation.design === "v2") {
    const title = label ?? t("common.filters");
    return (
      <button id={presentation.triggerId} type="button" className="nx-btn relative !h-11 !w-11 !min-h-0 !min-w-0 !rounded-lg !p-0 lg:!h-8 lg:!w-8" data-active={active}
        data-variant="secondary" aria-label={title} title={title} aria-haspopup="dialog"
        aria-expanded={presentation.open} onClick={() => presentation.setOpen(true)}>
        <SlidersHorizontal size={16} aria-hidden />
        {active && <span aria-hidden className="absolute right-1 top-1 h-2 w-2 rounded-full bg-green-500" />}
      </button>
    );
  }
  return (
    <div className="w-full sm:w-auto">
      <Button type="button" variant="secondary" className="w-full sm:w-auto"
        aria-expanded={presentation.isMobile ? presentation.open : desktopOpen}
        aria-controls={presentation.isMobile ? undefined : "filter-panel"}
        aria-haspopup={presentation.isMobile ? "dialog" : undefined}
        onClick={() => presentation.isMobile ? presentation.setOpen(true) : toggleDesktop?.()}>
        <Filter size={16} /> {presentation.isMobile || !desktopOpen ? t("common.filters") : t("common.hide_filters")}
      </Button>
    </div>
  );
}

export function FilterSurface({ presentation, desktopOpen, children, label }: {
  presentation: Presentation;
  desktopOpen?: boolean;
  children: ReactNode;
  label?: string;
}) {
  const { t } = useI18n();
  if (presentation.design === "v2") {
    return (
      <V2Modal open={presentation.open} onClose={() => presentation.setOpen(false)}
        title={label ?? t("common.filters")} closeLabel={t("common.done")}>
        <div style={{ padding: 4 }}>{children}</div>
      </V2Modal>
    );
  }
  if (presentation.isMobile) {
    return (
      <Modal open={presentation.open} onClose={() => presentation.setOpen(false)} title={t("common.filters")}>
        {children}
        <Button className="w-full" onClick={() => presentation.setOpen(false)}>{t("common.close")}</Button>
      </Modal>
    );
  }
  return desktopOpen ? <div id="filter-panel">{children}</div> : null;
}
