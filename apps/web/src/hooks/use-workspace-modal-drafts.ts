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
  mergeStored?: (value: T, stored: T) => T;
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
    const drafts = initialDraftId === null && !config.singleDraft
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
    mergeStored,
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
  const currentRef = useRef(currentDraft);
  useLayoutEffect(() => { currentRef.current = currentDraft; }, [currentDraft]);
  /** What a draft on the screen became when it was renamed: a call that began before that still means the same draft. */
  const renamedRef = useRef(new WeakMap<WorkspaceFormDraft<T>, WorkspaceFormDraft<T>>());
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
    const stored = mergeStored && readWorkspaceModalDrafts(window.localStorage, config).find(draft => draft.id === currentDraft.id);
    const merged = stored ? mergeStored!(value, stored.form) : value;
    const candidate = {
      ...currentDraft,
      schemaVersion,
      form: merged,
      preview: resolvedPreview,
    };
    if (latestRef.current.isMeaningful(merged)) {
      writeWorkspaceModalDraft(window.localStorage, config, candidate);
    } else {
      removeWorkspaceModalDraft(window.localStorage, config, currentDraft.id);
    }
  }, [
    config,
    currentDraft,
    currentGeneration,
    enabled,
    mergeStored,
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

  const clearCurrentDraft = useCallback(() => {
    if (!enabled || !currentDraft) return;
    // A rename just before this call has not rendered yet.
    let draft = currentDraft;
    for (let next = renamedRef.current.get(draft); next; next = renamedRef.current.get(draft)) draft = next;
    removeWorkspaceModalDraft(window.localStorage, config, draft.id);
    // Another draft may have been opened since then, and it stays.
    if (currentRef.current && currentRef.current !== draft) return;
    readyRef.current = false;
    setCurrentDraft(null);
  }, [config, currentDraft, enabled]);

  /**
   * The draft `from` got its id elsewhere, on the server: its copy in this browser goes on under that id. The answer
   * may come late, so the draft is found by its id, on the screen or not. A copy of another draft that already has the
   * id `to` (the server saved over that draft) keeps what was typed in it, under an id of its own.
   * Tells what happened to the draft on the screen, and the id that other copy has now.
   */
  const renameDraft = useCallback((from: string, to: string, linked: (form: T) => T, unlinked: (form: T) => T, retain?: (form: T) => boolean, persistCurrent = false) => {
    if (!enabled) return undefined;
    const current = currentRef.current;
    const find = (id: string) => readWorkspaceModalDrafts(window.localStorage, config).find((draft) => draft.id === id);
    const move = (draft: WorkspaceFormDraft<T>, id: string, form: T) => {
      removeWorkspaceModalDraft(window.localStorage, config, draft.id);
      const moved = writeWorkspaceModalDraft(window.localStorage, config, { ...draft, id, form });
      setPendingDrafts((list) => list.map((item) => (item.id === draft.id ? moved : item)));
    };
    const rename = (draft: WorkspaceFormDraft<T>, id: string) => {
      const next = { ...draft, id };
      renamedRef.current.set(draft, next);
      setCurrentDraft(currentRef.current = next);
    };
    let onScreen: "renamed" | "unlinked" | undefined, freed: string | undefined;
    const other = from === to ? undefined : find(to);
    if (from !== to && (other || current?.id === to)) {
      const free = freed = crypto.randomUUID();
      if (other) move(other, free, unlinked(other.form));
      if (current?.id === to) {
        rename(current, free);
        onScreen = "unlinked";
      }
    }
    const stored = find(from);
    if (stored) {
      const form = linked(stored.form);
      if (retain && !retain(form)) {
        removeWorkspaceModalDraft(window.localStorage, config, stored.id);
        setPendingDrafts(list => list.filter(item => item.id !== stored.id));
      } else move(stored, to, form);
    } else if (persistCurrent && current?.id === from) {
      writeWorkspaceModalDraft(window.localStorage, config, { ...current, id: to, form: linked(latestRef.current.value) });
    }
    if (current?.id === from) {
      if (from !== to) rename(current, to);
      onScreen = "renamed";
    }
    return { onScreen, freed };
  }, [config, enabled]);

  const storageKey = workspaceModalDraftStorageKey(namespace, workspaceId);
  useLayoutEffect(() => {
    if (!open || !enabled || !singleDraft) return;
    const handleClear = (event: Event) => {
      const { key, matches } = (event as CustomEvent<{ key: string; matches: (value: T) => boolean }>).detail;
      const latest = latestRef.current;
      if (key === storageKey && matches(latest.value)) latest.onRestore(latest.createInitialValue());
    };
    window.addEventListener(CLEAR_SINGLE_DRAFT_EVENT, handleClear);
    return () => window.removeEventListener(CLEAR_SINGLE_DRAFT_EVENT, handleClear);
  }, [enabled, open, singleDraft, storageKey]);

  const clearMatchingSingleDraft = useCallback((matches: (value: T) => boolean) => {
    if (!enabled || !singleDraft) return;
    const [saved] = readWorkspaceModalDrafts(window.localStorage, config);
    if (saved && matches(saved.form)) removeWorkspaceModalDraft(window.localStorage, config, saved.id);
    window.dispatchEvent(new CustomEvent(CLEAR_SINGLE_DRAFT_EVENT, { detail: { key: storageKey, matches } }));
  }, [config, enabled, singleDraft, storageKey]);

  const showDraftPicker = useCallback(() => {
    if (!enabled || !currentDraft) return;
    const stored = mergeStored && readWorkspaceModalDrafts(window.localStorage, config).find(draft => draft.id === currentDraft.id);
    const merged = stored ? mergeStored!(value, stored.form) : value;
    if (latestRef.current.isMeaningful(merged)) {
      writeWorkspaceModalDraft(window.localStorage, config, {
        ...currentDraft,
        form: merged,
        preview: latestRef.current.previewFor?.(value) ?? preview,
      });
    }
    readyRef.current = false;
    setPendingDrafts(readWorkspaceModalDrafts(window.localStorage, config));
  }, [config, currentDraft, enabled, mergeStored, preview, value]);

  return {
    pendingDrafts,
    currentDraft,
    storedDraft: (id: string) => readWorkspaceModalDrafts(window.localStorage, config).find(draft => draft.id === id),
    continueDraft,
    deleteDraft,
    createNewDraft: startCleanDraft,
    clearCurrentDraft,
    renameDraft,
    clearMatchingSingleDraft,
    showDraftPicker,
  };
}


// The caller keys this picker by type and workspace so each inbox starts from storage.
export function useWorkspaceModalDraftList<T>(config: WorkspaceDraftStorageConfig<T>) {
  const [drafts, setDrafts] = useState(() =>
    typeof window === "undefined" ? [] : readWorkspaceModalDrafts(window.localStorage, config),
  );
  return {
    drafts,
    deleteDraft: (draft: WorkspaceFormDraft<T>) => {
      removeWorkspaceModalDraft(window.localStorage, config, draft.id);
      setDrafts((current) => current.filter(({ id }) => id !== draft.id));
    },
  };
}
