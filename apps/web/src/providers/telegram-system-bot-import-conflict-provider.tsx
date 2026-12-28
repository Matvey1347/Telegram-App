"use client";

import {
  createContext,
  type PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { Button, Modal } from "@/components/ui/primitives";
import { uiCopy } from "@/lib/ui-i18n";
import { useOptionalI18n } from "./i18n-provider";

type ResolveConfirmation = (confirmed: boolean) => void;
const declineReplacement = () => Promise.resolve(false);

const TelegramSystemBotImportConflictContext = createContext<
  (() => Promise<boolean>) | null
>(null);

export function TelegramSystemBotImportConflictProvider({
  children,
}: PropsWithChildren) {
  const ui = uiCopy(useOptionalI18n()?.locale);
  const resolverRef = useRef<ResolveConfirmation | null>(null);
  const [open, setOpen] = useState(false);

  const finish = useCallback((confirmed: boolean) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setOpen(false);
    resolve?.(confirmed);
  }, []);

  const confirmReplacement = useCallback(() => {
    resolverRef.current?.(false);
    setOpen(true);
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
    });
  }, []);

  useEffect(
    () => () => {
      resolverRef.current?.(false);
      resolverRef.current = null;
    },
    [],
  );

  return (
    <TelegramSystemBotImportConflictContext.Provider value={confirmReplacement}>
      {children}
      <Modal
        open={open}
        onClose={() => finish(false)}
        title={ui.replaceImportTitle}
        size="xs"
      >
        <p className="text-sm leading-6 text-neutral-300">
          {ui.replaceImportText}
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => finish(false)}
          >
            {ui.cancel}
          </Button>
          <Button type="button" onClick={() => finish(true)}>
            {ui.replaceImport}
          </Button>
        </div>
      </Modal>
    </TelegramSystemBotImportConflictContext.Provider>
  );
}

export function useTelegramSystemBotImportConflict() {
  const confirmReplacement = useContext(TelegramSystemBotImportConflictContext);
  return confirmReplacement ?? declineReplacement;
}
