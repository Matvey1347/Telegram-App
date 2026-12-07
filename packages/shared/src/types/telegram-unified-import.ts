import type { TelegramContentHypothesisInput } from "./telegram-content-hypotheses";
import type { TelegramPublicationSlotKind } from "./telegram-publication-schedules";
import type { ResolvedEmoji } from "./resolved-emoji";

export const TELEGRAM_UNIFIED_IMPORT_VERSION = 1 as const;

export type TelegramUnifiedImportDeleteTarget = {
  id: string;
  imported?: boolean;
};

export type TelegramUnifiedImportEditorial = {
  sphere: string;
  rubric: string;
  sphereDescription?: string;
  rubricDescription?: string;
};

export type TelegramUnifiedImportManifest = {
  version: typeof TELEGRAM_UNIFIED_IMPORT_VERSION;
  groups?: Array<{
    ref: string;
    action: "CREATE" | "UPDATE" | "DELETE";
    id?: string;
    title?: string;
    icon?: string | null;
    imported?: boolean;
  }>;
  hypotheses?: Array<{
    ref: string;
    action: "CREATE" | "UPDATE" | "ARCHIVE" | "DELETE";
    id?: string;
    icon?: string | null;
    imported?: boolean;
    value?: Omit<TelegramContentHypothesisInput, "iconId">;
  }>;
  posts?: Array<{
    ref: string;
    action: "CREATE" | "UPDATE" | "DELETE";
    id?: string;
    title?: string;
    icon?: string | null;
    text?: string | null;
    imageUrls?: string[];
    imageSearch?: string[];
    editorial?: TelegramUnifiedImportEditorial;
    groupRef?: string | null;
    hypothesisRefs?: string[];
    imported?: boolean;
    approved?: boolean;
  }>;
  schedule?: Array<{
    action?: "SCHEDULE" | "UNSCHEDULE";
    postRef?: string;
    postId?: string;
    /** SLOT reserves an assigned publication slot; CUSTOM schedules independently. */
    placementMode?: "SLOT" | "CUSTOM";
    slotId?: string;
    scheduledAt?: string;
    slotKind?: TelegramPublicationSlotKind;
    imported?: boolean;
  }>;
  delete?: {
    groups?: TelegramUnifiedImportDeleteTarget[];
    hypotheses?: TelegramUnifiedImportDeleteTarget[];
    posts?: TelegramUnifiedImportDeleteTarget[];
  };
};

export type TelegramUnifiedImportPreviewItem = {
  ref: string;
  entityId?: string;
  action: string;
  label: string;
  icon?: string | null;
  iconPresentation?: ResolvedEmoji | null;
  description?: string | null;
  editorial?: {
    description: string | null;
    createsSphere?: boolean;
    createsRubric?: boolean;
  } | null;
  text?: string | null;
  imageUrls?: string[];
  scheduledAt?: string | null;
  placementMode?: "SLOT" | "CUSTOM" | null;
  slotId?: string | null;
  slotKind?: TelegramPublicationSlotKind | null;
  slotTitle?: string | null;
  valid: boolean;
  warnings: string[];
  errors: string[];
  status?: TelegramContentHypothesisInput["status"];
  /** Present for a locally editable ordinary draft at this revision. */
  draftUpdateRevision?: string;
  groupUpdateRevision?: string;
  hypothesisUpdateRevision?: string;
  imported?: boolean;
  approved?: boolean;
  changes?: Array<{
    field: string;
    before: string | null;
    after: string | null;
  }>;
};

export type TelegramUnifiedImportPreviewSection = {
  key: "groups" | "hypotheses" | "posts" | "schedule";
  items: TelegramUnifiedImportPreviewItem[];
  validCount: number;
  invalidCount: number;
};

export type TelegramUnifiedImportPreview = {
  version: typeof TELEGRAM_UNIFIED_IMPORT_VERSION;
  manifestHash: string;
  valid: boolean;
  sections: TelegramUnifiedImportPreviewSection[];
};

export type TelegramUnifiedImportSectionResult = {
  key: TelegramUnifiedImportPreviewSection["key"];
  created: number;
  updated: number;
  deleted: number;
  scheduled: number;
  unscheduled: number;
  failed: Array<{ ref: string; error: string }>;
};

export type TelegramUnifiedImportResult = {
  manifestHash: string;
  sections: TelegramUnifiedImportSectionResult[];
  /** The same manifest annotated with the operations that were applied. */
  manifest: TelegramUnifiedImportManifest;
};

export type TelegramDraftImportOperationStatus =
  | "PENDING"
  | "RUNNING"
  | "SUCCESS"
  | "PARTIAL"
  | "FAILED"
  | "CANCELLED";

export type TelegramDraftImportItem =
  | {
      ref: string;
      status: "CREATED" | "UPDATED";
      postId: string;
      hypothesesChanged?: true;
    }
  | {
      ref: string;
      status:
        | "GROUP_CREATED"
        | "GROUP_UPDATED"
        | "HYPOTHESIS_CREATED"
        | "HYPOTHESIS_UPDATED";
      entityId: string;
    }
  | { ref: string; status: "DELETED"; postId: string }
  | { ref: string; status: "FAILED"; error: string };

export type TelegramDraftImportOperation = {
  id: string;
  manifestHash: string;
  status: TelegramDraftImportOperationStatus;
  total: number;
  completed: number;
  items: TelegramDraftImportItem[];
  createdAt: string;
  updatedAt: string;
};

export type TelegramDraftImportAdmission = {
  clientCommandId: string;
  manifestHash: string;
  manifest: TelegramUnifiedImportManifest;
};

export function isDurableTelegramDraftImport(
  manifest: TelegramUnifiedImportManifest,
  preview?: TelegramUnifiedImportPreview,
) {
  const posts = [
    ...(manifest.posts ?? []),
    ...(manifest.delete?.posts ?? []).map((row) => ({
      ref: `delete:post:${row.id}`,
      action: "DELETE" as const,
      id: row.id,
      imported: row.imported,
      groupRef: undefined,
      hypothesisRefs: undefined,
    })),
  ];
  const groups = manifest.groups ?? [];
  const hypotheses = manifest.hypotheses ?? [];
  const groupRefs = new Set(groups.map((group) => group.ref));
  const hypothesisRefs = new Set(
    hypotheses.map((hypothesis) => hypothesis.ref),
  );
  const total = groups.length + hypotheses.length + posts.length;
  const updateIds = posts
    .filter((post) => post.action !== "CREATE")
    .map((post) => post.id);
  const groupUpdateIds = groups
    .filter((group) => group.action === "UPDATE")
    .map((group) => group.id);
  const groupPreviewItems = new Map(
    preview?.sections
      ?.find((section) => section.key === "groups")
      ?.items.map((item) => [item.ref, item]),
  );
  const hypothesisUpdateIds = hypotheses
    .filter((row) => row.action !== "CREATE")
    .map((row) => row.id);
  const hypothesisPreviewItems = new Map(
    preview?.sections
      ?.find((section) => section.key === "hypotheses")
      ?.items.map((item) => [item.ref, item]),
  );
  const previewItems = new Map(
    preview?.sections
      ?.find((section) => section.key === "posts")
      ?.items.map((item) => [item.ref, item]),
  );
  const validDraftUpdate = (
    post: NonNullable<TelegramUnifiedImportManifest["posts"]>[number],
  ) => {
    const item = previewItems.get(post.ref);
    return (
      (post.action === "UPDATE" || post.action === "DELETE") &&
      Boolean(post.id) &&
      (!preview ||
        (item?.entityId === post.id && Boolean(item?.draftUpdateRevision)))
    );
  };
  return Boolean(
    total > 0 &&
    total <= 100 &&
    groups.every(
      (group) =>
        !group.imported &&
        ((group.action === "CREATE" && !group.id) ||
          (group.action === "UPDATE" &&
            Boolean(group.id) &&
            (!preview ||
              (groupPreviewItems.get(group.ref)?.entityId === group.id &&
                Boolean(
                  groupPreviewItems.get(group.ref)?.groupUpdateRevision,
                ))))),
    ) &&
    hypotheses.every(
      (hypothesis) =>
        !hypothesis.imported &&
        ((hypothesis.action === "CREATE" && !hypothesis.id) ||
          ((hypothesis.action === "UPDATE" ||
            hypothesis.action === "ARCHIVE") &&
            Boolean(hypothesis.id) &&
            (hypothesis.value?.postIds === undefined ||
              Array.isArray(hypothesis.value.postIds)) &&
            (!preview ||
              (hypothesisPreviewItems.get(hypothesis.ref)?.entityId ===
                hypothesis.id &&
                Boolean(
                  hypothesisPreviewItems.get(hypothesis.ref)
                    ?.hypothesisUpdateRevision,
                ))))),
    ) &&
    !manifest.schedule?.length &&
    !manifest.delete?.groups?.length &&
    !manifest.delete?.hypotheses?.length &&
    new Set(updateIds).size === updateIds.length &&
    new Set(groupUpdateIds).size === groupUpdateIds.length &&
    new Set(hypothesisUpdateIds).size === hypothesisUpdateIds.length &&
    posts.every(
      (post) =>
        ((post.action === "CREATE" && !post.id) || validDraftUpdate(post)) &&
        !post.imported &&
        (!post.groupRef ||
          (post.action === "CREATE" && groupRefs.has(post.groupRef))) &&
        (post.hypothesisRefs ?? []).every((ref) => hypothesisRefs.has(ref)),
    ),
  );
}

export type TelegramUnifiedImportProgressSection =
  | "groups"
  | "hypotheses"
  | "posts"
  | "schedule"
  | "deletions";

export type TelegramUnifiedImportProgressItem = {
  kind: "phase" | "operation";
  section: TelegramUnifiedImportProgressSection;
  status: "started" | "completed" | "success" | "failed" | "skipped";
  action?:
    | "CREATE"
    | "UPDATE"
    | "ARCHIVE"
    | "DELETE"
    | "SCHEDULE"
    | "UNSCHEDULE";
  ref?: string;
  label?: string;
  message: string;
};
