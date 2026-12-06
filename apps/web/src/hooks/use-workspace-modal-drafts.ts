"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import {
  readWorkspaceModalDrafts,
  removeWorkspaceModalDraft,
  workspaceModalDraftStorageKey,
  writeWorkspaceModalDraft,
  type WorkspaceDraftPreview,
  type WorkspaceDraftStorageConfig,
  type WorkspaceFormDraft,
} from "@/lib/workspace-modal-drafts";

export type {
  WorkspaceDraftAvatar,
  WorkspaceDraftPreview,
  WorkspaceFormDraft,
} from "@/lib/workspace-modal-drafts";

type DraftOptions<T> = {
  namespace: string;
  workspaceId: string;
  open: boolean;
  enabled: boolean;
  value: T;
  createInitialValue: () => T;
  schemaVersion: number;
  initialDraftId?: string | null;
  singleDraft?: boolean;
  normalize?: (
    value: unknown,
    sourceSchemaVersion: number,
    index: number,
    envelope?: Record<string, unknown>,
  ) => T | null;
  legacyNamespaces?: string[];
  legacyKeys?: string[];
  onRestore: (value: T, draft?: WorkspaceFormDraft<T>) => void;
  isMeaningful: (value: T) => boolean;
  preview?: WorkspaceDraftPreview;
  previewFor?: (value: T) => WorkspaceDraftPreview | undefined;
};

const CLEAR_SINGLE_DRAFT_EVENT = "telegram-system:clear-single-draft";

function newEnvelope<T>(value: T, schemaVersion: number) {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    createdAt: now,
    updatedAt: now,
    schemaVersion,
    form: value,
  } satisfies WorkspaceFormDraft<T>;
}

function initializeDraftSession<T>(
  config: WorkspaceDraftStorageConfig<T>,
  schemaVersion: number,
  latest: MutableRefObject<{
    createInitialValue: () => T;
    onRestore: (value: T, draft?: WorkspaceFormDraft<T>) => void;
    isMeaningful: (value: T) => boolean;
    previewFor: ((value: T) => WorkspaceDraftPreview | undefined) | undefined;
  }>,
  ready: MutableRefObject<boolean>,
  setPending: Dispatch<SetStateAction<WorkspaceFormDraft<T>[]>>,
  setCurrent: Dispatch<SetStateAction<WorkspaceFormDraft<T> | null>>,
  initialDraftId?: string | null,
) {
  if (config.singleDraft || initialDraftId !== undefined) {
    const drafts =
      initialDraftId === null && !config.singleDraft
        ? []
        : readWorkspaceModalDrafts(window.localStorage, config);
    const draft = config.singleDraft
      ? drafts.find(({ form }) => latest.current.isMeaningful(form))
      : drafts.find(({ id }) => id === initialDraftId);
    const value = draft?.form ?? latest.current.createInitialValue();
    setCurrent(draft ?? newEnvelope(value, schemaVersion));
    setPending([]);
    ready.current = true;
    latest.current.onRestore(value, draft);
    return;
  }
  const storedDrafts = readWorkspaceModalDrafts(window.localStorage, config);
  const drafts = storedDrafts
    .filter((draft) => {
      if (latest.current.isMeaningful(draft.form)) return true;
      removeWorkspaceModalDraft(window.localStorage, config, draft.id);
      return false;
    })
    .map((draft) => {
      if (draft.preview || !latest.current.previewFor) return draft;
      return writeWorkspaceModalDraft(window.localStorage, config, {
        ...draft,
        preview: latest.current.previewFor(draft.form),
      });
    });
  const seed = latest.current.createInitialValue();
  setPending(drafts);
  setCurrent(newEnvelope(seed, schemaVersion));
  ready.current = drafts.length === 0;
  if (!drafts.length) latest.current.onRestore(seed);
}

export function useWorkspaceModalDrafts<T>(options: DraftOptions<T>) {
  const {
    namespace,
    workspaceId,
    open,
    enabled,
    value,
    createInitialValue,
    schemaVersion,
    initialDraftId,
    singleDraft,
    normalize,
    legacyNamespaces,
    legacyKeys,
    onRestore,
    isMeaningful,
    preview,
    previewFor,
  } = options;
  const [pendingDrafts, setPendingDrafts] = useState<WorkspaceFormDraft<T>[]>(
    [],
  );
  const [currentDraft, setCurrentDraft] =
    useState<WorkspaceFormDraft<T> | null>(null);
  const [currentGeneration, setCurrentGeneration] = useState(0);
  const readyRef = useRef(false);
  const generationRef = useRef(0);
  const latestRef = useRef({
    createInitialValue,
    onRestore,
    isMeaningful,
    previewFor,
    value,
  });
  useLayoutEffect(() => {
    latestRef.current = {
      createInitialValue,
      onRestore,
      isMeaningful,
      previewFor,
      value,
    };
  }, [createInitialValue, isMeaningful, onRestore, previewFor, value]);
  const legacyNamespacesKey = JSON.stringify(legacyNamespaces ?? []);
  const legacyKeysKey = JSON.stringify(legacyKeys ?? []);
  const config = useMemo<WorkspaceDraftStorageConfig<T>>(
    () => ({
      namespace,
      workspaceId,
      schemaVersion,
      normalize: normalize ?? ((candidate) => candidate as T),
      legacyNamespaces: JSON.parse(legacyNamespacesKey) as string[],
      legacyKeys: JSON.parse(legacyKeysKey) as string[],
      singleDraft,
    }),
    [
      legacyKeysKey,
      legacyNamespacesKey,
      namespace,
      normalize,
      schemaVersion,
      singleDraft,
      workspaceId,
    ],
  );

  useLayoutEffect(() => {
    if (!open || !enabled) {
      readyRef.current = false;
      return;
    }
    const generation = generationRef.current + 1;
    generationRef.current = generation;
    setCurrentGeneration(generation);
    initializeDraftSession(
      config,
      schemaVersion,
      latestRef,
      readyRef,
      setPendingDrafts,
      setCurrentDraft,
      initialDraftId,
    );
  }, [config, enabled, initialDraftId, open, schemaVersion]);

  const previewJson = JSON.stringify(previewFor?.(value) ?? preview);
  const resolvedPreview = useMemo<WorkspaceDraftPreview | undefined>(
    () => (previewJson ? JSON.parse(previewJson) : undefined),
    [previewJson],
  );
  useEffect(() => {
    if (
      !open ||
      !enabled ||
      !readyRef.current ||
      !currentDraft ||
      currentGeneration !== generationRef.current
    )
      return;
    const candidate = {
      ...currentDraft,
      schemaVersion,
      form: value,
      preview: resolvedPreview,
    };
    if (latestRef.current.isMeaningful(value)) {
      writeWorkspaceModalDraft(window.localStorage, config, candidate);
    } else {
      removeWorkspaceModalDraft(window.localStorage, config, currentDraft.id);
    }
  }, [
    config,
    currentDraft,
    currentGeneration,
    enabled,
    open,
    resolvedPreview,
    schemaVersion,
    value,
  ]);

  const continueDraft = useCallback(
    (draft: WorkspaceFormDraft<T>) => {
      if (!open || !enabled) return;
      setCurrentDraft(draft);
      latestRef.current.onRestore(draft.form, draft);
      readyRef.current = true;
      setPendingDrafts([]);
    },
    [enabled, open],
  );

  const startCleanDraft = useCallback(() => {
    if (!open || !enabled) return;
    const seed = latestRef.current.createInitialValue();
    setCurrentDraft(newEnvelope(seed, schemaVersion));
    latestRef.current.onRestore(seed);
    readyRef.current = true;
    setPendingDrafts([]);
  }, [enabled, open, schemaVersion]);

  const deleteDraft = useCallback(
    (draft: WorkspaceFormDraft<T>) => {
      if (!open || !enabled) return;
      removeWorkspaceModalDraft(window.localStorage, config, draft.id);
      setPendingDrafts((current) => {
        const remaining = current.filter((item) => item.id !== draft.id);
        if (!remaining.length) queueMicrotask(startCleanDraft);
        return remaining;
      });
    },
    [config, enabled, open, startCleanDraft],
  );

  // Durable command callers may require proof that their exact retry identity
  // is persisted before making the first request. Ordinary autosave remains
  // best-effort and the picker lifecycle is unchanged.
  const checkpointCurrentDraft = useCallback(
    (nextValue: T): boolean => {
      if (
        !open ||
        !enabled ||
        !currentDraft ||
        !readyRef.current ||
        currentGeneration !== generationRef.current
      )
        return false;
      try {
        writeWorkspaceModalDraft(window.localStorage, config, {
          ...currentDraft,
          form: nextValue,
          preview: latestRef.current.previewFor?.(nextValue) ?? preview,
        });
        const persisted = readWorkspaceModalDrafts(
          window.localStorage,
          config,
        ).find(({ id }) => id === currentDraft.id);
        return Boolean(
          persisted &&
          JSON.stringify(persisted.form) === JSON.stringify(nextValue),
        );
      } catch {
        return false;
      }
    },
    [config, currentDraft, currentGeneration, enabled, open, preview],
  );

  const clearCurrentDraft = useCallback(() => {
    if (!enabled || !currentDraft) return;
    removeWorkspaceModalDraft(window.localStorage, config, currentDraft.id);
    readyRef.current = false;
    setCurrentDraft(null);
  }, [config, currentDraft, enabled]);

  // A recovered server receipt proves only its submitted form. Re-read the
  // persisted envelope before removing it so a later edit or another tab is
  // not discarded by a stale completion callback.
  const clearCurrentDraftIf = useCallback(
    (matches: (value: T) => boolean) => {
      if (!enabled || !currentDraft) return false;
      const stored = readWorkspaceModalDrafts(window.localStorage, config).find(
        (draft) => draft.id === currentDraft.id,
      );
      if (!stored || !matches(stored.form)) return false;
      clearCurrentDraft();
      return true;
    },
    [clearCurrentDraft, config, currentDraft, enabled],
  );

  const deleteDraftIf = useCallback(
    (draft: WorkspaceFormDraft<T>, matches: (value: T) => boolean) => {
      if (!enabled || !open) return false;
      const stored = readWorkspaceModalDrafts(window.localStorage, config).find(
        (item) => item.id === draft.id,
      );
      if (!stored || !matches(stored.form)) return false;
      deleteDraft(stored);
      return true;
    },
    [config, deleteDraft, enabled, open],
  );

  const storageKey = workspaceModalDraftStorageKey(namespace, workspaceId);
  useLayoutEffect(() => {
    if (!open || !enabled || !singleDraft) return;
    const handleClear = (event: Event) => {
      const { key, matches } = (
        event as CustomEvent<{ key: string; matches: (value: T) => boolean }>
      ).detail;
      const latest = latestRef.current;
      if (key === storageKey && matches(latest.value))
        latest.onRestore(latest.createInitialValue());
    };
    window.addEventListener(CLEAR_SINGLE_DRAFT_EVENT, handleClear);
    return () =>
      window.removeEventListener(CLEAR_SINGLE_DRAFT_EVENT, handleClear);
  }, [enabled, open, singleDraft, storageKey]);

  const clearMatchingSingleDraft = useCallback(
    (matches: (value: T) => boolean) => {
      if (!enabled || !singleDraft) return;
      const [saved] = readWorkspaceModalDrafts(window.localStorage, config);
      if (saved && matches(saved.form))
        removeWorkspaceModalDraft(window.localStorage, config, saved.id);
      window.dispatchEvent(
        new CustomEvent(CLEAR_SINGLE_DRAFT_EVENT, {
          detail: { key: storageKey, matches },
        }),
      );
    },
    [config, enabled, singleDraft, storageKey],
  );

  const refreshDraftPicker = useCallback(
    (persistCurrent: boolean) => {
      if (!enabled) return;
      if (
        persistCurrent &&
        currentDraft &&
        latestRef.current.isMeaningful(value)
      ) {
        writeWorkspaceModalDraft(window.localStorage, config, {
          ...currentDraft,
          form: value,
          preview: latestRef.current.previewFor?.(value) ?? preview,
        });
      }
      readyRef.current = false;
      setPendingDrafts(readWorkspaceModalDrafts(window.localStorage, config));
    },
    [config, currentDraft, enabled, preview, value],
  );

  const showDraftPicker = useCallback(
    () => refreshDraftPicker(true),
    [refreshDraftPicker],
  );
  const reloadDraftPicker = useCallback(
    () => refreshDraftPicker(false),
    [refreshDraftPicker],
  );

  return {
    pendingDrafts,
    currentDraft,
    continueDraft,
    deleteDraft,
    createNewDraft: startCleanDraft,
    clearCurrentDraft,
    clearCurrentDraftIf,
    deleteDraftIf,
    checkpointCurrentDraft,
    clearMatchingSingleDraft,
    showDraftPicker,
    reloadDraftPicker,
  };
}

// The caller keys this picker by type and workspace so each inbox starts from storage.
export function useWorkspaceModalDraftList<T>(
  config: WorkspaceDraftStorageConfig<T>,
) {
  const [drafts, setDrafts] = useState(() =>
    typeof window === "undefined"
      ? []
      : readWorkspaceModalDrafts(window.localStorage, config),
  );
  return {
    drafts,
    deleteDraft: (draft: WorkspaceFormDraft<T>) => {
      removeWorkspaceModalDraft(window.localStorage, config, draft.id);
      setDrafts((current) => current.filter(({ id }) => id !== draft.id));
    },
  };
}
