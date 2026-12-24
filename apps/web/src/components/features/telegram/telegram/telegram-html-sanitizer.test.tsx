import { renderWithI18n as render } from "@/test/render-with-i18n";
import { describe, expect, it } from "vitest";
import { sanitizeTelegramHtml } from "./telegram-html-sanitizer";
import { normalizeTelegramFormattedHtml } from "./telegram-formatted-html";
import { EditableTelegramPreviewText, TelegramPostPreview } from "./telegram-post-preview";

const evil =
  '<b>ok</b><img src=x onerror="alert(1)"><script>alert(2)</script><a href="javascript:alert(3)" onclick="x()">l</a><i style="x" onmouseover="y">i</i>';

describe("sanitizeTelegramHtml", () => {
  it("drops dangerous tags, handlers, style and javascript: hrefs", () => {
    const out = sanitizeTelegramHtml(evil);
    expect(out).toBe("<b>ok</b><a>l</a><i>i</i>");
    expect(out).not.toMatch(/onerror|<script|javascript|onclick|style/i);
  });
  it("blocks obfuscated javascript: hrefs", () => {
    expect(sanitizeTelegramHtml('<a href="java&#x73;cript:alert(1)">x</a>')).toBe("<a>x</a>");
    expect(sanitizeTelegramHtml('<a href=" jav\tascript:alert(1)">x</a>')).toBe("<a>x</a>");
  });
  it("keeps allowed tags, safe links and nested formatting", () => {
    const html =
      '<b><i>x</i></b><a href="https://a.io/?q=1&amp;r=2">l</a><a href="tg://user?id=1">t</a><tg-spoiler>s</tg-spoiler><blockquote expandable>q</blockquote><pre language="js"><code class="language-js">1</code></pre><tg-emoji emoji-id="5">e</tg-emoji>';
    expect(sanitizeTelegramHtml(html)).toBe(html);
  });
  it("keeps del, ins and strike", () => {
    const html = "<del>a</del><ins>b</ins><strike>c</strike>";
    expect(sanitizeTelegramHtml(html)).toBe(html);
  });
  it("escapes stray angle brackets", () => {
    expect(sanitizeTelegramHtml("a < b <img src=x onerror=1")).toBe("a &lt; b &lt;img src=x onerror=1");
  });
  it("does not throw on prototype tag names or invalid numeric entities", () => {
    expect(sanitizeTelegramHtml("<constructor x=1>a</constructor><toString>b")).toBe("ab");
    expect(sanitizeTelegramHtml('<a href="&#999999999;">x</a>')).toBe("<a>x</a>");
  });
  it("is applied by normalizeTelegramFormattedHtml", () => {
    expect(normalizeTelegramFormattedHtml(evil, "Copy")).not.toMatch(/onerror|<script|javascript/i);
  });
});

describe("TelegramPostPreview formattedHtml", () => {
  it("renders no dangerous nodes but keeps formatting", () => {
    const { container } = render(
      <TelegramPostPreview channelTitle="C" text="t" formattedHtml={evil} imageUrls={[]} />,
    );
    const body = container.querySelector(".telegram-preview-text")!;
    expect(body.querySelector("img,script,[onerror],[onclick],[style]")).toBeNull();
    expect(body.querySelector("a")?.getAttribute("href")).toBeNull();
    expect(body.querySelector("b")?.textContent).toBe("ok");
  });
});

describe("EditableTelegramPreviewText formattedHtml", () => {
  it("renders no dangerous nodes", () => {
    const { container } = render(
      <EditableTelegramPreviewText value="t" formattedHtml={evil} customEmojiPacks={[]} onChange={() => {}} />,
    );
    expect(container.querySelector("img,script,[onerror],[onclick],[style]")).toBeNull();
    expect(container.querySelector("b")?.textContent).toBe("ok");
  });
});
