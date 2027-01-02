"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { normalizeClientLink } from "@telegram-system/shared";
import { Button, Input } from "@/components/ui/primitives";
import { ModalDraftPicker } from "@/components/ui/modal-draft-picker";
import { StepField } from "@/components/ui/v2/step-parts";
import { useWorkspaceModalDrafts } from "@/hooks/use-workspace-modal-drafts";
import { telegramAdSalesApi } from "@/lib/api";
import { selectedWorkspaceDraftScope } from "@/lib/workspace-modal-drafts";
import { clientChannelsKey, clientLinksKey, clientRegionalGridsKey, useLinkText } from "./crm-client-link-text";
import { defaultRegionalChannel, regionsFromChannelTitles } from "./regional-channel-names";
import { parseRegionalLinks } from "./parse-regional-links";

type Entry = { name: string; url: string };
type Result = Entry & { entryId?: string; title: string; region: string; status: "known" | "unknown" | "mismatch" | "invalid" | "failed" };
type LocalDraft = { text: string; edits: Record<string, { title: string; region: string }>; primaryUrl: string };
const emptyDraft = (): LocalDraft => ({ text: "", edits: {}, primaryUrl: "" });
function normalizeDraft(value: unknown): LocalDraft | null {
  if (!value || typeof value !== "object") return null;
  const draft = value as Partial<LocalDraft>;
  if (typeof draft.text !== "string") return null;
  const edits = Object.fromEntries(Object.entries(draft.edits ?? {}).filter(([, edit]) =>
    edit && typeof edit.title === "string" && typeof edit.region === "string"));
  return { text: draft.text, edits, primaryUrl: typeof draft.primaryUrl === "string" ? draft.primaryUrl : "" };
}

export function RegionalChannelsForm({ advertiserId, onDone, onBusyChange, existingUrls = [] }: {
  advertiserId: string; onDone: () => void; onBusyChange?: (busy: boolean) => void; existingUrls?: string[];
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
            rows.push({ ...item, title: result.title || item.name, entryId: result.entryId, region: "", status: result.state });
          else rows.push({ ...item, title: item.name, region: "", status: result.state });
        } catch {
          rows.push({ ...item, title: item.name, region: "", status: "failed" });
        }
        setResults([...rows]);
      }
      if (!paused && alive.current) {
        const good = rows.filter(row => row.entryId);
        const suggestions = regionsFromChannelTitles(good.map(row => row.title));
        // A name the client wrote, such as a city, says the region better than a guess from the titles.
        const regions = good.map((row, i) => row.name && row.name !== row.title ? row.name : suggestions[i]);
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
  return <div className="space-y-3">
    <p className="text-xs text-neutral-400">{t("crmClients.regional.format")}</p>
    {!queue && <>
      <StepField label={t("crmClients.regional.input")}><textarea aria-label={t("crmClients.regional.input")} value={text} disabled={busy}
        className="min-h-28 w-full rounded border border-neutral-700 bg-neutral-950 p-2 text-sm text-neutral-100" onChange={event => setLocalDraft({ ...emptyDraft(), text: event.target.value })} /></StepField>
      {parsed.links.map((item, index) => <p key={index} className="break-all text-sm">{item.name} · {item.url}{existing.has(normalizeClientLink(item.url)) ? ` · ${t("crmClients.regional.alreadySaved")}` : ""}</p>)}
      {parsed.duplicates.map((item, index) => <p key={`d${index}`} className="break-all text-sm">{t("crmClients.links.duplicates")}: {item.url}</p>)}
      {parsed.unrecognized.map((line, index) => <p key={`u${index}`} className="break-all text-sm">{t("crmClients.links.unrecognized")}: {line}</p>)}
      <Button type="button" disabled={!parsed.links.length || busy} onClick={() => void start()}>{t("crmClients.regional.check")}</Button>
    </>}
    {queue && <>
      <p role="status" className="text-xs text-neutral-400">{t("crmClients.links.progress", { done: String(results.length), total: String(queue.length) })}</p>
      {results.map((row, index) => <div key={index} className="space-y-1 break-words text-sm">
        <p className="break-all">{row.url} — {statusText[row.status]}</p>
        {review && row.entryId && <>
          <Input aria-label={t("crmClients.regional.channelName", { number: String(index + 1) })} maxLength={160} value={row.title} onChange={event => { const title = event.target.value; setResults(old => old.map((item, i) => i === index ? { ...item, title } : item)); setLocalDraft(old => ({ ...old, edits: { ...old.edits, [row.url]: { title, region: row.region } } })); }} />
          <Input aria-label={t("crmClients.regional.region", { number: String(index + 1) })} maxLength={160} value={row.region} onChange={event => { const region = event.target.value; setResults(old => old.map((item, i) => i === index ? { ...item, region } : item)); setLocalDraft(old => ({ ...old, edits: { ...old.edits, [row.url]: { title: row.title, region } } })); }} />
          <Button type="button" variant="secondary" className="max-w-full !whitespace-normal break-all text-left" aria-pressed={selected[primary]?.entryId === row.entryId} onClick={() => { setPrimary(selected.findIndex(item => item.entryId === row.entryId)); setLocalDraft(old => ({ ...old, primaryUrl: row.url })); }}>
            {t(selected[primary]?.entryId === row.entryId ? "crmClients.regional.primary" : "crmClients.regional.choosePrimary", { name: row.region || row.title })}
          </Button>
        </>}
      </div>)}
      {!review && !busy && <div className="space-y-2">
        {wait > 0 && <p role="status">{t(waitKind === "flood" ? "crmClients.links.wait" : "crmClients.links.waitLocal", { seconds: String(wait) })}</p>}
        <Button type="button" disabled={!ready} onClick={() => void check(draftId, queue, results.length, results)}>{t("crmClients.links.retry")}</Button>
        <Button type="button" variant="secondary" onClick={() => { setQueue(null); setWait(0); setResults([]); onBusyChange?.(false); }}>{t("crmClients.regional.cancel")}</Button>
      </div>}
      {review && <Button type="button" disabled={busy || !selected.length || selected.some(row => !row.title.trim() || !row.region.trim())} onClick={() => void save()}>{t("crmClients.regional.save")}</Button>}
    </>}
    {error && <p role="alert" className="text-amber-200">{t("crmClients.links.failed")}</p>}
  </div>;
}
