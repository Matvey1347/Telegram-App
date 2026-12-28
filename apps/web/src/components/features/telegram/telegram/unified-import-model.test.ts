import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TELEGRAM_UNIFIED_IMPORT_INSTRUCTION } from "@telegram-system/shared";
import { interpolateTranslation } from "@/i18n/types";
import { useUiText, type UiText } from "@/i18n/ui-text";
import { RussianI18nProvider } from "@/test/render-with-i18n";
import { parseUnifiedImportManifest as parseManifest } from "./unified-import-model";

const tx: UiText = (source, values) => interpolateTranslation(source, values);
const parseUnifiedImportManifest = (raw: string) => parseManifest(raw, tx);

describe("parseUnifiedImportManifest", () => {
  it("accepts all unified import sections", () => {
    const manifest = parseUnifiedImportManifest(
      JSON.stringify({
        version: 1,
        groups: [],
        hypotheses: [],
        posts: [],
        schedule: [],
        delete: { groups: [], hypotheses: [], posts: [] },
      }),
    );
    expect(manifest.version).toBe(1);
  });

  it("rejects malformed sections before preview", () => {
    expect(() =>
      parseUnifiedImportManifest('{"version":1,"posts":{}}'),
    ).toThrow("posts");
  });

  it("converts a plain exported post array into a v1 posts manifest", () => {
    const manifest = parseUnifiedImportManifest(
      JSON.stringify([
        {
          title: "Morning post",
          text: "Warm text",
          icon: "🌞",
          urls: ["https://i.pinimg.com/example.jpg"],
          editorial: { sphere: "Health", rubric: "Daily practice" },
        },
        {
          title: "Evening post",
          text: "Evening text",
          imageUrls: ["https://example.com/evening.jpg"],
        },
      ]),
    );

    expect(manifest).toEqual({
      version: 1,
      posts: [
        expect.objectContaining({
          ref: "post-import-1",
          action: "CREATE",
          title: "Morning post",
          icon: "🌞",
          imageUrls: ["https://i.pinimg.com/example.jpg"],
          editorial: { sphere: "Health", rubric: "Daily practice" },
          imported: false,
          approved: false,
        }),
        expect.objectContaining({
          ref: "post-import-2",
          title: "Evening post",
          imageUrls: ["https://example.com/evening.jpg"],
        }),
      ],
    });
  });

  it("reports the malformed item when an imported post array contains a scalar", () => {
    expect(() => parseUnifiedImportManifest('[{"title":"Post"}, 42]')).toThrow(
      "Post 2 must be a JSON object.",
    );
  });

  it("explains a malformed file in the interface language", () => {
    const { result } = renderHook(() => useUiText(), { wrapper: RussianI18nProvider });
    const parse = (raw: string) => () => parseManifest(raw, result.current);
    expect(parse('[{"title":"Post"}, 42]')).toThrow("Публикация 2 должна быть JSON-объектом.");
    expect(parse("{")).toThrow("Файл должен содержать корректный JSON.");
    expect(parse('{"version":1,"posts":{}}')).toThrow("Раздел posts должен быть массивом.");
  });

  it("documents the editorial import with scheduling and deletion", () => {
    expect(TELEGRAM_UNIFIED_IMPORT_INSTRUCTION).toContain('"editorial": {');
    expect(TELEGRAM_UNIFIED_IMPORT_INSTRUCTION).toContain('"sphere":');
    expect(TELEGRAM_UNIFIED_IMPORT_INSTRUCTION).toContain('"rubric":');
    expect(TELEGRAM_UNIFIED_IMPORT_INSTRUCTION).not.toContain('"groups":');
    expect(TELEGRAM_UNIFIED_IMPORT_INSTRUCTION).not.toContain('"hypotheses":');
    expect(TELEGRAM_UNIFIED_IMPORT_INSTRUCTION).toContain('"delete": { "posts": [] }');
    expect(TELEGRAM_UNIFIED_IMPORT_INSTRUCTION).toContain(
      'массив schedule обязан содержать ровно N отдельных операций SCHEDULE',
    );
  });

  it("rejects malformed nested delete sections", () => {
    expect(() =>
      parseUnifiedImportManifest(
        '{"version":1,"delete":{"posts":{"id":"post-1"}}}',
      ),
    ).toThrow("delete.posts");
  });
});
