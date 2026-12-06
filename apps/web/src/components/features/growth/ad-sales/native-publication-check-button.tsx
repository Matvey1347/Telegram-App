"use client";

import { useRef, useState } from "react";
import { SearchCheck } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import type { NativePublicationCheckResult } from "./check-saved-native-publication";

export function NativePublicationCheckButton({
  channelTitle,
  disabled,
  onCheck,
}: {
  channelTitle: string;
  disabled?: boolean;
  onCheck: () => Promise<NativePublicationCheckResult>;
}) {
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [result, setResult] = useState<
    "failed" | NativePublicationCheckResult | null
  >(null);
  const check = async () => {
    if (disabled || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setResult(null);
    try {
      setResult(await onCheck());
    } catch {
      setResult("failed");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  return (
    <div className="mt-2 min-w-0 space-y-1 border-t border-neutral-800 pt-2">
      <Button
        type="button"
        variant="secondary"
        disabled={busy || disabled}
        aria-label={`Check Telegram publication for ${channelTitle}`}
        onClick={(event) => {
          event.stopPropagation();
          void check();
        }}
      >
        <SearchCheck size={16} aria-hidden="true" />{" "}
        {busy ? "Checking Telegram…" : "Check Telegram publication"}
      </Button>
      <p className="text-xs text-neutral-400">
        Checks the original Telegram schedule without sending or deleting a
        message.
      </p>
      {result === "failed" && (
        <p role="alert" className="text-xs text-amber-300">
          Publication could not be verified yet. No publication or deletion is
          inferred.
        </p>
      )}
      {result === "verified-refresh-required" && (
        <p role="status" className="text-xs text-amber-300">
          Verification was accepted, but the saved deal could not be refreshed.
          Reload the latest deal to see the result.
        </p>
      )}
      {result === "refreshed" && (
        <p role="status" className="text-xs text-emerald-300">
          Telegram publication verified. Saved deal refreshed.
        </p>
      )}
    </div>
  );
}
