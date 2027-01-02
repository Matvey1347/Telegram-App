"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LoaderCircle, Pencil } from "lucide-react";
import { FieldLabelScope, framedName, useFieldScope } from "@/components/ui/field-frame";
import { Input } from "@/components/ui/primitives";
import { useAppearance } from "@/providers/appearance-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type { TranslationKey } from "@/i18n/catalog";

export type CampaignSelectOption = {
  value: string;
  label: string;
  labelContent?: React.ReactNode;
  iconUrl?: string;
  iconEmoji?: string;
  iconFallback?: string;
  icon?: React.ReactNode;
  description?: string;
  searchText?: string;
  badgeClassName?: string;
  /** `labelContent` is a badge already: no frame around the chosen one. */
  plainChip?: boolean;
  edit?: { label: string; onClick: () => void };
};

function SelectOptionVisual({ option }: { option: CampaignSelectOption }) {
  if (option.icon) return option.icon;
  if (option.iconUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={option.iconUrl}
        className="h-5 w-5 shrink-0 rounded-full object-cover"
        alt=""
      />
    );
  }
  if (option.iconEmoji) {
    return (
      <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center text-[15px] leading-none">
        {option.iconEmoji}
      </span>
    );
  }
  return null;
}

export function CampaignMultiValueSelect({
  value,
  onChange,
  options,
  placeholder,
  onOpen,
  loading = false,
  loadingLabel = "Loading options…",
  canCreateOption,
  normalizeSearch,
  onCreateOption,
  createOptionLabel,
  action,
  secondaryAction,
}: {
  value: string[];
  onChange: (value: string[]) => void;
  options: CampaignSelectOption[];
  placeholder: string;
  onOpen?: () => void;
  loading?: boolean;
  loadingLabel?: string;
  canCreateOption?: (input: string) => boolean;
  /** Maps the typed text before filtering (e.g. pasted URL → canonical). */
  normalizeSearch?: (input: string) => string;
  onCreateOption?: (input: string) => void | Promise<void>;
  createOptionLabel?: string;
  action?: { label: string; onClick: () => void };
  secondaryAction?: { label: string; onClick: () => void };
}) {
  const v2 = useAppearance().appearance.design === "v2";
  const i18n = useOptionalI18n();
  const tr = (key: TranslationKey, fallback: string) => {
    const message = i18n?.t(key);
    return message && message !== key ? message : fallback;
  };
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [menuStyle, setMenuStyle] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
  } | null>(null);
  const selectedIds = new Set(value || []);
  const selected = options.filter((option) => selectedIds.has(option.value));
  const field = useFieldScope();
  const filteredOptions = options.filter((option) =>
    `${option.label} ${option.description || ""} ${option.searchText || ""}`
      .toLocaleLowerCase()
      .includes((normalizeSearch?.(search.trim()) ?? search.trim()).toLocaleLowerCase()),
  );
  const canCreate = Boolean(
    onCreateOption && search.trim() && canCreateOption?.(search.trim()),
  );

  useEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const viewportPadding = 16;
      const width = Math.min(
        Math.max(rect.width, 280),
        window.innerWidth - viewportPadding * 2,
      );
      const left = Math.min(
        Math.max(viewportPadding, rect.left),
        window.innerWidth - width - viewportPadding,
      );
      const viewport = window.visualViewport;
      const viewportTop = viewport?.offsetTop ?? 0;
      const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
      const estimatedHeight = Math.min(360, Math.max(0, viewportBottom - viewportTop - viewportPadding * 2));
      const spaceBelow = viewportBottom - rect.bottom - viewportPadding;
      const showAbove =
        spaceBelow < 220 && rect.top > estimatedHeight + viewportPadding;
      setMenuStyle({
        left,
        width,
        maxHeight: estimatedHeight,
        // Both ways the list ends above the keyboard, even when the field itself is under it.
        top: Math.max(
          viewportTop + viewportPadding,
          Math.min(viewportBottom - estimatedHeight - viewportPadding, showAbove ? rect.top - estimatedHeight - 8 : rect.bottom + 8),
        ),
      });
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    window.visualViewport?.addEventListener("resize", updatePosition);
    window.visualViewport?.addEventListener("scroll", updatePosition);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
      window.visualViewport?.removeEventListener("resize", updatePosition);
      window.visualViewport?.removeEventListener("scroll", updatePosition);
    };
  }, [open]);

  const toggle = (optionValue: string) =>
    onChange(
      selectedIds.has(optionValue)
        ? value.filter((item) => item !== optionValue)
        : [...value, optionValue],
    );

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          // Calling onOpen from React's functional state updater lets the
          // parent query update while this component is rendering. Keep all
          // parent work in the click event itself instead.
          if (open) {
            setSearch("");
            setOpen(false);
            return;
          }
          onOpen?.();
          setOpen(true);
        }}
        aria-label={framedName(undefined, field.name, selected.map((option) => option.label).join(", ") || (loading ? loadingLabel : placeholder))}
        aria-describedby={field.errorId}
        data-field
        className={`flex w-full min-w-0 flex-wrap items-center gap-2 rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-1 text-left text-sm text-white ${v2 ? "min-h-[46px] max-sm:min-h-11" : "min-h-9"}`}
      >
        {selected.length ? (
          selected.map((option) => (
            <span
              key={option.value}
              className={`inline-flex min-w-0 max-w-full items-center gap-1.5 text-xs ${option.plainChip ? "" : "rounded-full border border-neutral-600 px-2 py-0.5"}`}
            >
              <SelectOptionVisual option={option} />
              <span
                className={`${option.badgeClassName ? "" : "min-w-0 truncate"} ${option.badgeClassName ?? ""}`}
              >
                {option.labelContent ?? option.label}
              </span>
            </span>
          ))
        ) : loading ? (
          <span className="inline-flex items-center gap-2 text-neutral-400">
            <LoaderCircle size={15} className="animate-spin" /> {loadingLabel}
          </span>
        ) : (
          <span className="text-neutral-400">{placeholder}</span>
        )}
      </button>
      {open && menuStyle
        ? createPortal(
            <div className="fixed inset-0 z-[180]">
              <button
                type="button"
                aria-label={tr("ads.select_close", "Close select")}
                className="absolute inset-0 cursor-default bg-transparent"
                onClick={() => {
                  setOpen(false);
                  setSearch("");
                }}
              />
              <div
                className="absolute flex flex-col overflow-hidden rounded-xl border border-neutral-700 bg-neutral-900 shadow-2xl"
                style={menuStyle}
                onClick={(event) => event.stopPropagation()}
              >
                <div className="border-b border-neutral-800 p-2">
                  <FieldLabelScope><Input
                    autoFocus
                    aria-label={tr("ads.select_search", "Search...")}
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        event.preventDefault();
                        setOpen(false);
                        setSearch("");
                      }
                    }}
                    placeholder={tr("ads.select_search", "Search...")}
                    className="bg-neutral-950"
                  /></FieldLabelScope>
                </div>
                <div className="min-h-0 overflow-auto p-1">
                  {loading ? (
                    <div className="flex items-center justify-center gap-2 px-3 py-4 text-sm text-neutral-400">
                      <LoaderCircle size={15} className="animate-spin" />
                      {loadingLabel}
                    </div>
                  ) : null}
                  {!loading &&
                    filteredOptions.map((option) => (
                      <div key={option.value} className="flex items-center">
                      <button
                        type="button"
                        onClick={() => toggle(option.value)}
                        className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm text-neutral-200 hover:bg-neutral-800"
                      >
                        <SelectOptionVisual option={option} />
                        <span className="min-w-0 flex-1">
                          <span
                            className={`${option.badgeClassName ? "" : "block truncate"} ${option.badgeClassName ?? ""}`}
                          >
                            {option.labelContent ?? option.label}
                          </span>
                          {option.description ? (
                            <span className="block truncate text-xs text-neutral-500">
                              {option.description}
                            </span>
                          ) : null}
                        </span>
                        <span className="text-blue-300">
                          {selectedIds.has(option.value) ? "✓" : ""}
                        </span>
                      </button>
                      {option.edit && <button type="button" aria-label={option.edit.label} title={option.edit.label} className="flex size-11 shrink-0 items-center justify-center rounded-lg text-neutral-400 hover:bg-neutral-800" onClick={() => { setOpen(false); setSearch(""); triggerRef.current?.focus(); option.edit?.onClick(); }}><Pencil size={16} aria-hidden /></button>}
                      </div>
                    ))}
                  {!loading && canCreate ? (
                    <button
                      type="button"
                      disabled={creating}
                      onClick={async () => {
                        if (!onCreateOption) return;
                        setCreating(true);
                        try {
                          await onCreateOption(search.trim());
                          setSearch("");
                          setOpen(false);
                        } catch {
                          // The registration hook presents the verification error.
                        } finally {
                          setCreating(false);
                        }
                      }}
                      className="w-full border-t border-neutral-800 px-3 py-2 text-left text-sm font-medium text-blue-300 hover:bg-neutral-800 disabled:opacity-50"
                    >
                      {creating ? tr("ads.select_verifying", "Verifying invite link…") : createOptionLabel ?? tr("ads.select_verify", "Verify and add this invite link")}
                    </button>
                  ) : null}
                  {action && <button type="button" className="w-full border-t border-neutral-800 px-3 py-2 text-left text-sm font-medium text-blue-300" onClick={() => { setOpen(false); setSearch(""); triggerRef.current?.focus(); action.onClick(); }}>{action.label}</button>}
                  {secondaryAction && <button type="button" className="w-full border-t border-neutral-800 px-3 py-2 text-left text-sm font-medium text-blue-300" onClick={() => { setOpen(false); setSearch(""); triggerRef.current?.focus(); secondaryAction.onClick(); }}>{secondaryAction.label}</button>}
                  {!loading && !filteredOptions.length && !canCreate ? (
                    <p className="px-3 py-3 text-center text-sm text-neutral-500">
                      {tr("ads.select_empty", "No options found")}
                    </p>
                  ) : null}
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
