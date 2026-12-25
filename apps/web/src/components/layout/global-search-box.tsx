"use client";

import Link from "@/components/navigation/link";
import { useEffect, useId, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useDismissiblePopover } from "@/hooks/use-dismissible-popover";
import { Search } from "lucide-react";
import { globalSearchApi, type GlobalSearchResult } from "@/lib/api";
import styles from "./app-pwa-navigation.module.css";
import { useI18n } from "@/providers/i18n-provider";

function SearchResultIcon({ result }: { result: GlobalSearchResult }) {
  if (result.iconUrl) {
    return (
      // Search results may use Telegram-hosted image URLs outside Next's static allowlist.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={result.iconUrl}
        alt=""
        className="h-7 w-7 shrink-0 rounded-md object-cover"
      />
    );
  }
  if (result.iconEmoji) {
    return (
      <span className="flex h-7 w-7 shrink-0 items-center justify-center text-base">
        {result.iconEmoji}
      </span>
    );
  }
  return (
    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-neutral-700 bg-neutral-800 text-xs font-semibold text-neutral-200">
      {(result.title.trim()[0] || result.label.trim()[0] || "?").toUpperCase()}
    </span>
  );
}

function GlobalSearchBox({
  query,
  onQueryChange,
  focused,
  onFocusedChange,
  onResultSelected,
  results,
  isFetching,
}: {
  query: string;
  onQueryChange: (value: string) => void;
  focused: boolean;
  onFocusedChange: (value: boolean) => void;
  onResultSelected: () => void;
  results: GlobalSearchResult[];
  isFetching: boolean;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  const showResults = focused && query.trim().length >= 2;
  return (
    <div className="relative">
      <div className="relative">
        <Search
          size={15}
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-500"
        />
        <input
          ref={input}
          aria-label={t("navigation.searchEverything")}
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          onFocus={() => onFocusedChange(true)}
          onKeyDown={(event) => {
            if (event.key === "Escape") onFocusedChange(false);
          }}
          placeholder={t("navigation.searchEverything")}
          className="h-10 w-full rounded-xl border border-neutral-800 bg-neutral-900/45 pl-9 pr-3 text-sm text-neutral-100 outline-none transition placeholder:text-neutral-600 focus:border-blue-600 focus:bg-neutral-900/70 focus:ring-1 focus:ring-blue-600"
        />
      </div>
      {showResults ? (
        <div
          className="absolute left-0 right-0 top-full z-50 mt-2 max-h-96 overflow-auto rounded-lg border border-neutral-800 bg-neutral-950 p-1 shadow-2xl"
          onMouseDown={(event) => event.preventDefault()}
        >
          {isFetching ? (
            <p className="px-3 py-2 text-sm text-neutral-400">
              {t("common.searching")}
            </p>
          ) : null}
          {!isFetching && results.length ? (
            <div className="space-y-1">
              {results.map((result) => (
                <Link
                  key={`${result.type}-${result.id}`}
                  href={result.href}
                  onClick={() => {
                    onResultSelected();
                  }}
                  className="flex min-w-0 items-center gap-2 rounded-md px-2 py-2 text-sm text-neutral-200 hover:bg-neutral-900"
                >
                  <SearchResultIcon result={result} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-white">
                      {result.title}
                    </span>
                    <span className="block truncate text-xs text-neutral-500">
                      {result.label}
                      {result.subtitle ? ` · ${result.subtitle}` : ""}
                    </span>
                  </span>
                </Link>
              ))}
            </div>
          ) : null}
          {!isFetching && !results.length ? (
            <p className="px-3 py-2 text-sm text-neutral-400">
              {t("common.noResults")}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function GlobalSearchButton() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const id = useId();
  const close = () => {
    setOpen(false);
    setQuery("");
    setDebouncedQuery("");
    setFocused(false);
  };
  useDismissiblePopover({ open, onDismiss: close, triggerRef: trigger, contentRef: popup });
  useEffect(() => {
    if (!open) return;
    const timeout = window.setTimeout(() => setDebouncedQuery(query.trim()), 220);
    return () => window.clearTimeout(timeout);
  }, [open, query]);
  const results = useQuery({
    queryKey: ["global-search", debouncedQuery],
    queryFn: () => globalSearchApi.search(debouncedQuery),
    enabled: open && debouncedQuery.length >= 2,
  });

  return (
    <div className="relative">
      <button ref={trigger} type="button" aria-label={t("navigation.searchEverything")} title={t("navigation.searchEverything")}
        aria-expanded={open} aria-controls={open ? id : undefined} aria-haspopup="dialog"
        className="grid size-8 cursor-pointer place-items-center rounded-lg border border-neutral-800 text-neutral-300 hover:bg-neutral-800"
        onClick={() => open ? close() : setOpen(true)}>
        <Search size={16} aria-hidden="true" />
      </button>
      {open && (
        <div ref={popup} id={id} role="dialog" aria-label={t("navigation.searchEverything")}
          className={`${styles.searchPanel} absolute top-full z-50 mt-2 w-[min(19rem,calc(100vw-2.75rem))] lg:w-[26rem] rounded-xl border border-neutral-800 bg-neutral-950 p-2 shadow-xl`}>
          <GlobalSearchBox query={query} onQueryChange={setQuery} focused={focused}
            onFocusedChange={setFocused} onResultSelected={close}
            results={results.data ?? []} isFetching={results.isFetching || query.trim() !== debouncedQuery} />
        </div>
      )}
    </div>
  );
}
