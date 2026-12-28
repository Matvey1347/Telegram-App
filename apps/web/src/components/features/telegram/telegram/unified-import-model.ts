import type { UiText } from "@/i18n/ui-text";
import {
  TELEGRAM_UNIFIED_IMPORT_VERSION,
  type TelegramUnifiedImportEditorial,
  type TelegramUnifiedImportManifest,
} from "@telegram-system/shared";

export const UNIFIED_IMPORT_SECTIONS = [
  "groups",
  "hypotheses",
  "posts",
  "schedule",
] as const;

type JsonRecord = Record<string, unknown>;

function stringValue(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function stringList(value: unknown) {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function parseEditorial(
  value: unknown,
  index: number,
  tx: UiText,
): TelegramUnifiedImportEditorial | undefined {
  if (value === undefined) return undefined;
  const row = value as Partial<TelegramUnifiedImportEditorial> | null;
  if (
    !row ||
    typeof row !== "object" ||
    Array.isArray(row) ||
    typeof row.sphere !== "string" ||
    !row.sphere.trim() ||
    typeof row.rubric !== "string" ||
    !row.rubric.trim()
  ) {
    throw new Error(
      tx("Post {number}: set the sphere and rubric in editorial.", {
        number: index + 1,
      }),
    );
  }
  return { ...row, sphere: row.sphere, rubric: row.rubric };
}

/**
 * The channel exporter commonly produces a plain array of posts. Accept it at
 * the boundary and make the equivalent v1 manifest before previewing, so the
 * canonical API keeps receiving one explicit contract.
 */
function manifestFromPostArray(
  value: unknown[],
  tx: UiText,
): TelegramUnifiedImportManifest {
  const refs = new Set<string>();
  const posts = value.map((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error(tx("Post {number} must be a JSON object.", { number: index + 1 }));
    }
    const source = item as JsonRecord;
    const title = stringValue(source.title);
    if (!title) {
      throw new Error(tx("Post {number} has no title.", { number: index + 1 }));
    }
    const ref = stringValue(source.ref) || `post-import-${index + 1}`;
    if (refs.has(ref)) {
      throw new Error(tx("Duplicate post ref: {ref}.", { ref }));
    }
    refs.add(ref);
    const action = stringValue(source.action);
    const editorial = parseEditorial(source.editorial, index, tx);
    const normalizedAction: "CREATE" | "UPDATE" | "DELETE" =
      action === "UPDATE" || action === "DELETE" ? action : "CREATE";
    return {
      ref,
      action: normalizedAction,
      ...(stringValue(source.id) ? { id: stringValue(source.id) } : {}),
      title,
      ...(typeof source.icon === "string" || source.icon === null
        ? { icon: source.icon }
        : {}),
      ...(typeof source.text === "string" || source.text === null
        ? { text: source.text }
        : {}),
      imageUrls: stringList(source.imageUrls ?? source.urls),
      imageSearch: stringList(source.imageSearch),
      ...(editorial && { editorial }),
      ...(typeof source.groupRef === "string" || source.groupRef === null
        ? { groupRef: source.groupRef }
        : {}),
      hypothesisRefs: stringList(source.hypothesisRefs),
      imported: source.imported === true,
      approved: source.approved === true,
    };
  });
  return { version: TELEGRAM_UNIFIED_IMPORT_VERSION, posts };
}

export function parseUnifiedImportManifest(
  raw: string,
  tx: UiText,
): TelegramUnifiedImportManifest {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error(tx("The file must contain valid JSON."));
  }
  if (Array.isArray(value)) {
    return manifestFromPostArray(value, tx);
  }
  if (!value || typeof value !== "object") {
    throw new Error(tx("The root of the file must be a JSON object."));
  }
  const manifest = value as Partial<TelegramUnifiedImportManifest>;
  if (manifest.version !== TELEGRAM_UNIFIED_IMPORT_VERSION) {
    throw new Error(
      tx("Only version {version} is supported.", {
        version: TELEGRAM_UNIFIED_IMPORT_VERSION,
      }),
    );
  }
  for (const section of UNIFIED_IMPORT_SECTIONS) {
    if (manifest[section] !== undefined && !Array.isArray(manifest[section])) {
      throw new Error(tx("Section {section} must be an array.", { section }));
    }
  }
  if (manifest.delete !== undefined) {
    if (
      !manifest.delete ||
      typeof manifest.delete !== "object" ||
      Array.isArray(manifest.delete)
    ) {
      throw new Error(tx("Section delete must be an object."));
    }
    for (const section of ["groups", "hypotheses", "posts"] as const) {
      if (
        manifest.delete[section] !== undefined &&
        !Array.isArray(manifest.delete[section])
      ) {
        throw new Error(tx("Section {section} must be an array.", {
            section: `delete.${section}`,
          }));
      }
    }
  }
  manifest.posts?.forEach((post, index) =>
    parseEditorial(post?.editorial, index, tx),
  );
  return manifest as TelegramUnifiedImportManifest;
}
