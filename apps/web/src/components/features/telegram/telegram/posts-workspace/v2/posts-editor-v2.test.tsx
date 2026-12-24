import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TelegramManagedPostEditor } from "../telegram-managed-post-editor";
import { TelegramPostsEditorV2 } from "./posts-editor-v2";

const preview = vi.hoisted(() => vi.fn());
vi.mock("../telegram-post-workspace-lazy-views", () => ({
  TelegramPostPreview: (props: Record<string, unknown>) => {
    preview(props);
    return <div data-testid="preview" />;
  },
}));
vi.mock("../telegram-draft-editor", () => ({ TelegramDraftEditor: () => <div data-testid="editor" /> }));
vi.mock("../telegram-post-sidebar", () => ({ TelegramPostSidebar: () => <div data-testid="list" /> }));

const model = {
  t: (key: string) => key,
  channelTitle: "News",
  channelPhotoUrl: null,
  text: "Hello",
  isReadOnlyTelegramPost: false,
  editingMeta: null,
  customEmojiPacks: { data: { packs: [] } },
  imageUrls: ["https://example.test/a.png"],
  mediaItems: [{ type: "photo", url: "https://example.test/a.png" }],
  buttonRows: [[{ text: "Open", url: "https://example.test" }]],
  textEditorRef: { current: null },
  setText: () => undefined,
  longTextMode: "IMAGES_THEN_TEXT",
  effectiveCaptionLengthMax: 1024,
  effectiveMessageLengthMax: 4096,
} as never;

const data = (props: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(props).filter(([, value]) => typeof value !== "function"));

describe("posts editor v2", () => {
  beforeEach(() => preview.mockClear());

  it("shows the same preview as the classic editor", () => {
    render(<TelegramManagedPostEditor model={model} />).unmount();
    render(<TelegramPostsEditorV2 model={model} />);
    const [classic, v2] = preview.mock.calls.map(([props]) => data(props));
    expect(v2).toEqual(classic);
    expect(v2).toMatchObject({ text: "Hello", buttonRows: [[{ text: "Open" }]] });
  });

  it("puts the list first, then the editor with the preview beside it", () => {
    const { container } = render(<TelegramPostsEditorV2 model={model} />);
    const order = [...container.querySelectorAll("[data-testid]")].map((node) => node.getAttribute("data-testid"));
    expect(order).toEqual(["list", "editor", "preview"]);
  });

  it("keeps every style rule inside the v2 design", () => {
    const css = readFileSync(resolve(__dirname, "posts-editor-v2.module.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const selectors = [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)].map((match) => match[1].trim());
    expect(selectors.length).toBeGreaterThan(5);
    for (const selector of selectors) expect(selector).toMatch(/^:global\(html\[data-design="v2"\]\) /);
  });
});
