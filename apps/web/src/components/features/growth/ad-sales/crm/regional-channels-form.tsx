"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { normalizeClientLink } from "@telegram-system/shared";
import { Button, Input, Select, Textarea } from "@/components/ui/primitives";
import { channelOptionIcon } from "@/components/ui/option-icon";
import { ModalDraftPicker } from "@/components/ui/modal-draft-picker";
import { StepField } from "@/components/ui/v2/step-parts";
import { useWorkspaceModalDrafts } from "@/hooks/use-workspace-modal-drafts";
import { telegramAdSalesApi } from "@/lib/api";
import { selectedWorkspaceDraftScope } from "@/lib/workspace-modal-drafts";
import { clientChannelsKey, clientLinksKey, clientRegionalGridsKey, useLinkText } from "./crm-client-link-text";
import { defaultRegionalChannel, regionsFromChannelTitles } from "./regional-channel-names";
import { parseRegionalLinks } from "./parse-regional-links";

type Entry = { name: string; url: string };
type Result = Entry & { entryId?: string; title: string; named?: boolean; region: string; status: "known" | "unknown" | "mismatch" | "invalid" | "failed" };
type LocalDraft = { text: string; edits: Record<string, { title: string; region: string }>; primaryUrl: string };
const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
const chip = "max-w-full rounded-full bg-neutral-800 px-2.5 py-1 text-[13px] wrap-anywhere";
const note = "text-[13px] text-neutral-500 wrap-anywhere";
const emptyDraft = (): LocalDraft => ({ text: "", edits: {}, primaryUrl: "" });
function normalizeDraft(value: unknown): LocalDraft | null {
  if (!value || typeof value !== "object") return null;
  const draft = value as Partial<LocalDraft>;
  if (typeof draft.text !== "string") return null;
  const edits = Object.fromEntries(Object.entries(draft.edits ?? {}).filter(([, edit]) =>
    edit && typeof edit.title === "string" && typeof edit.region === "string"));
  return { text: draft.text, edits, primaryUrl: typeof draft.primaryUrl === "string" ? draft.primaryUrl : "" };
}

/** `footer` is where the window keeps its buttons, so they stay in sight under a long list. */
export function RegionalChannelsForm({ advertiserId, footer, onDone, onBusyChange, existingUrls = [] }: {
  advertiserId: string; footer: HTMLElement | null; onDone: () => void; onBusyChange?: (busy: boolean) => void; existingUrls?: string[];
}) {
  const { t } = useLinkText();
  const queryClient = useQueryClient();
  const [localDraft, setLocalDraft] = useState<LocalDraft>(emptyDraft);
  const { text } = localDraft;
  const drafts = useWorkspaceModalDrafts({
    namespace: `crm-regional-grid:${advertiserId}`, workspaceId: selectedWorkspaceDraftScope(),
    open: true, enabled: true, value: localDraft, createInitialValue: emptyDraft, schemaVersion: 1, normalize: normalizeDraft,
    isMeaningful: value => Boolean(value.text.trim()), onRestore: setLocalDraft,
    previewFor: value => ({ title: value.text.split(/\r?\n/).find(Boolean)?.slice(0, 100) || "" }),
  });
  const [draftId, setDraftId] = useState("");
  const [queue, setQueue] = useState<Entry[] | null>(null);
  const [results, setResults] = useState<Result[]>([]);
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState(false);
  const [wait, setWait] = useState(0);
  const [waitKind, setWaitKind] = useState<"wait" | "flood">("wait");
  const [ready, setReady] = useState(false);
  const [primary, setPrimary] = useState(0);
  const [error, setError] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    if (!wait) return;
    const deadline = Date.now() + wait * 1000;
    let timer: ReturnType<typeof setTimeout>;
    const wake = () => {
      const remaining = deadline - Date.now();
      if (remaining > 0) timer = setTimeout(wake, Math.min(remaining, 2147483647));
      else { setWait(0); setReady(true); }
    };
    wake();
    return () => clearTimeout(timer);
  }, [wait]);
  const parsed = useMemo(() => parseRegionalLinks(text), [text]);
  const existing = new Set(existingUrls.map(normalizeClientLink).filter(Boolean));
  const selected = results.filter(row => row.entryId);

  async function check(id: string, items: Entry[], start: number, previous: Result[]) {
    setBusy(true); onBusyChange?.(true); setError(false);
    const rows = [...previous];
    let paused = false;
    try {
      for (let i = start; i < items.length && alive.current; i++) {
        if (i > start) await new Promise(resolve => setTimeout(resolve, 1100));
        if (!alive.current) break;
        const item = items[i];
        try {
          const result = await telegramAdSalesApi.inspectRegionalChannel(advertiserId, id, { title: item.name, url: item.url });
          if (!alive.current) break;
          if (result.state === "wait" || result.state === "flood") {
            paused = true; setWaitKind(result.state); setWait(result.retryAfterSeconds); setReady(false); break;
          }
          if (result.state === "known" || result.state === "unknown")
            rows.push({ ...item, title: result.title || item.name, named: Boolean(result.title), entryId: result.entryId, region: "", status: result.state });
          else rows.push({ ...item, title: result.state === "mismatch" ? result.title : item.name, region: "", status: result.state });
        } catch {
          rows.push({ ...item, title: item.name, region: "", status: "failed" });
        }
        setResults([...rows]);
      }
      if (!paused && alive.current) {
        const good = rows.filter(row => row.entryId);
        const suggestions = regionsFromChannelTitles(good.map(row => row.title));
        // A name the client wrote, such as a city, says the region better than a guess from the titles.
        const regions = good.map((row, i) => row.name && !sameName(row.name, row.title) ? row.name : suggestions[i]);
        let next = 0;
        setResults(rows.map(row => {
          if (!row.entryId) return row;
          const region = regions[next++];
          return { ...row, ...(localDraft.edits[row.url] ?? { title: row.title, region }) };
        }));
        const savedPrimary = good.findIndex(row => row.url === localDraft.primaryUrl);
        setPrimary(savedPrimary >= 0 ? savedPrimary : defaultRegionalChannel(regions));
        setReview(true);
      }
    } finally {
      if (alive.current) setBusy(false);
      if (!paused || !alive.current) onBusyChange?.(false);
    }
  }

  async function start() {
    setBusy(true); onBusyChange?.(true); setError(false);
    try {
      const draft = await telegramAdSalesApi.createRegionalGridDraft(advertiserId);
      if (!alive.current) return;
      setDraftId(draft.id); setQueue(parsed.links); setResults([]);
      await check(draft.id, parsed.links, 0, []);
    } catch { if (alive.current) { setError(true); setBusy(false); onBusyChange?.(false); } }
  }

  async function save() {
    if (!selected.length || selected.some(row => !row.title.trim() || !row.region.trim())) return;
    setBusy(true); onBusyChange?.(true); setError(false);
    try {
      await telegramAdSalesApi.finalizeRegionalGrid(advertiserId, draftId, selected.map(row => ({ entryId: row.entryId!, title: row.title.trim(), region: row.region.trim() })), primary);
      await Promise.all([clientChannelsKey(advertiserId), clientLinksKey(advertiserId), clientRegionalGridsKey(advertiserId)].map(queryKey => queryClient.invalidateQueries({ queryKey })));
      drafts.clearCurrentDraft();
      if (alive.current) onDone();
    } catch { if (alive.current) setError(true); }
    finally { if (alive.current) setBusy(false); onBusyChange?.(false); }
  }

  const statusText = { known: t("crmClients.links.verified"), unknown: t("crmClients.links.unverified"), mismatch: t("crmClients.links.otherChannel"), invalid: t("crmClients.links.invalidRegional"), failed: t("crmClients.links.failed") };
  if (drafts.pendingDrafts.length) return <ModalDraftPicker drafts={drafts.pendingDrafts} onContinue={drafts.continueDraft} onDelete={drafts.deleteDraft} onCreateNew={drafts.createNewDraft} />;
  const edit = (row: Result, change: { title?: string; region?: string }) => {
    const { title, region } = { ...row, ...change };
    setResults(old => old.map(item => item.url === row.url ? { ...item, title, region } : item));
    setLocalDraft(old => ({ ...old, edits: { ...old.edits, [row.url]: { title, region } } }));
  };
  const changeList = () => { setQueue(null); setReview(false); setWait(0); setReady(false); setResults([]); onBusyChange?.(false); };
  const incomplete = !selected.length || selected.some(row => !row.title.trim() || !row.region.trim());
  return <div className="space-y-4">
    {!queue && <>
      <StepField label={t("crmClients.regional.input")} hint={t("crmClients.regional.format")}>
        <Textarea aria-label={t("crmClients.regional.input")} value={text} disabled={busy} rows={6}
          onChange={event => setLocalDraft({ ...emptyDraft(), text: event.target.value })} />
      </StepField>
      {parsed.links.length > 0 && <section className="space-y-2">
        <p role="status" className="text-sm font-medium">{t("crmClients.regional.found", { count: String(parsed.links.length) })}</p>
        <ul className="flex flex-wrap gap-1.5">{parsed.links.map(item => <li key={item.url} className={chip}>
          {item.name || item.url}{existing.has(normalizeClientLink(item.url)) ? ` · ${t("crmClients.regional.alreadySaved")}` : ""}
        </li>)}</ul>
      </section>}
      {parsed.duplicates.length > 0 && <p className={note}>{t("crmClients.links.duplicates")}: {parsed.duplicates.map(item => item.name || item.url).join(", ")}</p>}
      {parsed.unrecognized.length > 0 && <p className={note}>{t("crmClients.regional.skipped")}: {parsed.unrecognized.join(" · ")}</p>}
    </>}
    {queue && <>
      <p role="status" className="text-sm font-medium">{t("crmClients.links.progress", { done: String(results.length), total: String(queue.length) })}</p>
      {review && selected.length > 1 && <StepField label={t("crmClients.regional.main")} plain>
        <Select aria-label={t("crmClients.regional.main")} value={selected[primary]?.entryId} disabled={busy} onChange={event => {
          const index = selected.findIndex(row => row.entryId === event.target.value);
          setPrimary(index); setLocalDraft(old => ({ ...old, primaryUrl: selected[index].url }));
        }}>{selected.map(row => <option key={row.entryId} value={row.entryId} {...channelOptionIcon(row)}>{row.region || row.title}</option>)}</Select>
      </StepField>}
      <ul className="divide-y divide-neutral-800">{results.map((row, index) => <li key={row.url} className="space-y-2 py-3 first:pt-0">
        <div className="min-w-0 wrap-anywhere">
          <p className="text-sm font-medium">{(row.entryId ? row.title || row.name : row.name) || row.url}</p>
          <p className={`text-xs ${row.entryId ? "text-neutral-500" : "text-amber-200"}`}>{statusText[row.status]}{row.status === "mismatch" ? `: ${row.title}` : ""}</p>
        </div>
        {review && row.entryId && <>
          {!row.named && <StepField label={t("crmClients.channels.name")}><Input aria-label={t("crmClients.regional.channelName", { number: String(index + 1) })}
            maxLength={160} value={row.title} disabled={busy} onChange={event => edit(row, { title: event.target.value })} /></StepField>}
          <StepField label={t("crmClients.regional.regionLabel")}><Input aria-label={t("crmClients.regional.region", { number: String(index + 1) })}
            maxLength={160} value={row.region} disabled={busy} onChange={event => edit(row, { region: event.target.value })} /></StepField>
        </>}
      </li>)}</ul>
      {!review && !busy && wait > 0 && <p role="status" className="text-sm">{t(waitKind === "flood" ? "crmClients.links.wait" : "crmClients.links.waitLocal", { seconds: String(wait) })}</p>}
    </>}
    {error && <p role="alert" className="text-sm text-amber-200">{t("crmClients.links.failed")}</p>}
    {footer && createPortal(!queue
      ? <Button type="button" loading={busy} disabled={!parsed.links.length} onClick={() => void start()}>{t("crmClients.regional.check")}</Button>
      : <>
        {(review || !busy) && <Button type="button" variant="secondary" disabled={busy} onClick={changeList}>{t("crmClients.regional.changeList")}</Button>}
        {review ? <Button type="button" loading={busy} disabled={incomplete} onClick={() => void save()}>{t("crmClients.regional.save")}</Button>
          : !busy && <Button type="button" disabled={!ready} onClick={() => void check(draftId, queue, results.length, results)}>{t("crmClients.links.retry")}</Button>}
      </>, footer)}
  </div>;
}
