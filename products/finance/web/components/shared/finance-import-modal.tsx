"use client";

import { Check, Clipboard, FileJson, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  CONSUMER_FINANCE_IMPORT_MAX_BYTES,
} from "@consumer-finance/web/lib/api/consumer-finance-portability-api";
import { Button, Modal } from "@consumer-finance/web/components/ui";
import { useFinanceImport } from "@consumer-finance/web/components/hooks/use-finance-import";
import type { FinanceLocale } from "@consumer-finance/web/components/i18n/core";
import { financeSettingsCopy } from "@consumer-finance/web/components/i18n/settings";
import { FINANCE_REPLACEMENT_PAUSED } from "@consumer-finance/web/components/portability/finance-replacement-pause";
import { financeImportInstructions } from "@consumer-finance/web/components/shared/finance-import-instructions";

export function FinanceImportModal({
  open,
  botId,
  locale,
  onResume,
  onClose,
}: {
  open: boolean;
  botId: string;
  locale: FinanceLocale;
  /** An import started before this page is still running: the window has its progress to show. */
  onResume: () => void;
  onClose: () => void;
}) {
  const copy = financeSettingsCopy(locale);
  const copiedTimerRef = useRef<number | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [mode, setMode] = useState<"ADD" | "REPLACE">("ADD");
  const [dragging, setDragging] = useState(false);
  const [copyDone, setCopyDone] = useState(false);
  const instructions = useMemo(
    () => financeImportInstructions(locale),
    [locale],
  );

  useEffect(
    () => () => {
      if (copiedTimerRef.current !== null)
        window.clearTimeout(copiedTimerRef.current);
    },
    [],
  );

  const selectFile = async (next: File | null) => {
    if (importing) return;
    setFileError("");
    setFile(null);
    if (!next) return;
    if (
      !next.name.toLowerCase().endsWith(".json") ||
      next.size > CONSUMER_FINANCE_IMPORT_MAX_BYTES
    ) {
      setFileError(copy.invalidImportFile);
      return;
    }
    try {
      const parsed = JSON.parse(await next.text()) as Record<string, unknown>;
      const { version, mode: documentMode } = parsed;
      if (
        parsed.format !== "telegram-system.consumer-finance" ||
        (version !== 1 && version !== 2) ||
        (documentMode !== "ADD" &&
          documentMode !== "REPLACE" &&
          !(version === 2 && documentMode === "READ_ONLY")) ||
        !parsed.data
      ) {
        throw new Error("invalid envelope");
      }
      setFile(next);
    } catch {
      setFileError(copy.invalidImportFile);
    }
  };

  const reset = () => {
    setFile(null);
    setFileError("");
    setConfirmed(false);
    setMode("ADD");
    setCopyDone(false);
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  };
  const { importing, cancelling, run, start, cancel } = useFinanceImport({
    botId,
    locale,
    onResume,
    onDone: () => {
      reset();
      onClose();
    },
  });
  /** Closing the window leaves the import running; a refused file is still here when it opens again. */
  const close = () => {
    if (!importing) reset();
    onClose();
  };
  const progress = run?.progress;
  const shownFile = file?.name ?? run?.fileName;
  const percent = progress
    ? Math.round((progress.current / Math.max(progress.total, 1)) * 100)
    : 0;

  return (
    <Modal
      open={open}
      onClose={close}
      title={copy.importTitle}
      size="xl"
      closeLabel={copy.closeImport}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          {importing ? (
            <Button
              variant="secondary"
              loading={cancelling}
              onClick={cancel}
            >
              {copy.cancelImport}
            </Button>
          ) : (
            <Button variant="cancel" onClick={close}>
              {copy.cancel}
            </Button>
          )}
          <Button
            loading={importing}
            disabled={!file || !confirmed || importing}
            onClick={() => file && void start(file, mode)}
          >
            <Upload size={16} />
            {importing ? copy.importingData : copy.startImport}
          </Button>
        </div>
      }
    >
      <div className="grid min-h-0 gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(320px,0.8fr)]">
        <section className="min-w-0">
          <p className="text-sm leading-6 text-neutral-400">
            {copy.importDescription}
          </p>
          <div className="mt-4 overflow-hidden rounded-xl border border-neutral-700 bg-neutral-950/70">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-800 px-3 py-2">
              <h4 className="text-sm font-medium">{copy.importInstruction}</h4>
              <Button
                variant="cancel"
                className="!px-3 !py-1.5"
                onClick={async () => {
                  await navigator.clipboard.writeText(instructions);
                  setCopyDone(true);
                  if (copiedTimerRef.current !== null)
                    window.clearTimeout(copiedTimerRef.current);
                  copiedTimerRef.current = window.setTimeout(
                    () => setCopyDone(false),
                    1800,
                  );
                }}
              >
                {copyDone ? <Check size={15} /> : <Clipboard size={15} />}
                {copyDone ? copy.instructionCopied : copy.copyInstruction}
              </Button>
            </div>
            <pre className="max-h-[42vh] overflow-auto whitespace-pre-wrap p-4 text-xs leading-5 text-neutral-300 [scrollbar-color:#3f3f46_transparent]">
              {instructions}
            </pre>
          </div>
        </section>

        <section className="flex min-w-0 flex-col gap-3">
            <label
              className={`flex min-h-44 cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-4 py-6 text-center transition ${dragging ? "border-sky-400 bg-sky-500/10" : "border-neutral-600 bg-neutral-950/50 hover:border-neutral-500 hover:bg-neutral-800/50"}`}
              onDragEnter={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragOver={(event) => event.preventDefault()}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                void selectFile(event.dataTransfer.files[0] ?? null);
              }}
            >
              <input
                type="file"
                accept="application/json,.json"
                className="sr-only"
                disabled={importing}
                onChange={(event) =>
                  void selectFile(event.currentTarget.files?.[0] ?? null)
                }
              />
              {shownFile ? (
                <>
                  <FileJson size={32} className="text-emerald-300" />
                  <span className="mt-3 max-w-full truncate text-sm font-medium text-white">
                    {shownFile}
                  </span>
                  {file ? (
                    <span className="mt-1 text-xs text-neutral-500">
                      {(file.size / 1024).toFixed(1)} KB
                    </span>
                  ) : null}
                </>
              ) : (
                <>
                  <Upload size={30} className="text-sky-300" />
                  <span className="mt-3 text-sm font-medium text-neutral-100">
                    {copy.dropImportFile}
                  </span>
                  <span className="mt-1 text-xs text-neutral-500">
                    {copy.importFileHelp}
                  </span>
                </>
              )}
            </label>
          {fileError ? (
            <p role="alert" className="text-sm text-rose-300">
              {fileError}
            </p>
          ) : null}

            <fieldset className="rounded-xl border border-neutral-800 bg-neutral-950/45 p-3">
              <legend className="px-1 text-sm font-medium text-neutral-200">
                {copy.importMode}
              </legend>
              <div
                role="radiogroup"
                className="mt-1 grid grid-cols-2 gap-1 rounded-xl bg-neutral-900 p-1"
              >
                {(["ADD", "REPLACE"] as const).map((value) => {
                  const active = mode === value;
                  const destructive = value === "REPLACE";
                  return (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={
                        importing || (destructive && FINANCE_REPLACEMENT_PAUSED)
                      }
                      onClick={() => {
                        setMode(value);
                        setConfirmed(false);
                      }}
                      className={`min-h-10 rounded-lg px-3 text-sm font-medium outline-none transition focus-visible:ring-2 focus-visible:ring-sky-300 ${active ? (destructive ? "bg-rose-950 text-rose-200 shadow-[inset_0_0_0_1px_rgb(244_63_94/0.5)]" : "bg-sky-600 text-white") : "text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"}`}
                    >
                      {destructive
                        ? copy.importModeReplace
                        : copy.importModeAdd}
                    </button>
                  );
                })}
              </div>
              <p
                className={`mt-2 text-xs leading-5 ${mode === "REPLACE" ? "text-rose-300" : "text-neutral-500"}`}
              >
                {mode === "REPLACE"
                  ? copy.importModeReplaceHelp
                  : copy.importModeAddHelp}
              </p>
              {FINANCE_REPLACEMENT_PAUSED ? (
                <p className="mt-2 text-xs leading-5 text-amber-300">
                  {copy.replacementPaused}
                </p>
              ) : null}
            </fieldset>

            <label
              className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm leading-5 ${mode === "REPLACE" ? "border-rose-900/80 bg-rose-950/20 text-rose-100" : "border-neutral-800 bg-neutral-950/45 text-neutral-300"}`}
            >
              <input
                type="checkbox"
                checked={confirmed}
                disabled={importing}
                onChange={(event) => setConfirmed(event.target.checked)}
                className="mt-0.5 h-4 w-4 accent-blue-500"
              />
              <span>
                {mode === "REPLACE"
                  ? copy.importReplacesData
                  : copy.importAddsData}
              </span>
            </label>

          {importing ? (
            <div
              role="status"
              aria-live="polite"
              className="rounded-xl border border-sky-900/70 bg-sky-950/20 p-3"
            >
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="font-medium">{copy.importProgress}</span>
                <span className="tabular-nums text-sky-200">{percent}%</span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-neutral-800">
                <div
                  className="h-full rounded-full bg-sky-400 transition-[width] duration-300"
                  style={{ width: `${percent}%` }}
                />
              </div>
              <p className="mt-2 text-xs text-neutral-400">
                {copy.importPhases[progress?.item.phase ?? "VALIDATING"]} ·{" "}
                {copy.importSections[progress?.item.section ?? "document"]}
              </p>
              <p className="mt-1 text-xs text-neutral-400">
                {copy.importGoesOn}
              </p>
            </div>
          ) : null}
        </section>
      </div>
    </Modal>
  );
}
