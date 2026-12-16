import {
  listPostLinks,
  normalizeReplacementLink,
  replaceAllLinksInPost,
  type LinkReplaceablePost,
} from "@telegram-system/shared";
import { describe, expect, it } from "vitest";

const NEW = "https://t.me/+newInvite";
const post = (overrides: Partial<LinkReplaceablePost> = {}): LinkReplaceablePost => ({
  text: "",
  buttonRows: [],
  ...overrides,
});

describe("replaceAllLinksInPost", () => {
  it("replaces several different links in one text and counts them", () => {
    const result = replaceAllLinksInPost(
      post({ text: "A https://a.com/x and http://b.org/y?z=1 or t.me/chan" }),
      NEW,
    );
    expect(result.post.text).toBe(`A ${NEW} and ${NEW} or ${NEW}`);
    expect(result.replacedCount).toBe(3);
  });

  it("keeps the label of a markdown link and replaces its target", () => {
    const result = replaceAllLinksInPost(
      post({ text: "Join [our channel](https://t.me/old) now" }),
      NEW,
    );
    expect(result.post.text).toBe(`Join [our channel](${NEW}) now`);
  });

  it("replaces both href and visible URL in formatted HTML and escapes the new link", () => {
    const result = replaceAllLinksInPost(
      post({
        text: "x",
        formattedHtml:
          '<a href="https://old.com/?a=1&amp;b=2">go</a> <a href="https://old.com">https://old.com</a>',
      }),
      "https://new.com/?a=1&b=2",
    );
    expect(result.post.formattedHtml).toBe(
      '<a href="https://new.com/?a=1&amp;b=2">go</a> <a href="https://new.com/?a=1&amp;b=2">https://new.com/?a=1&amp;b=2</a>',
    );
  });

  it("replaces markdown, HTML and plain text consistently without double counting", () => {
    const result = replaceAllLinksInPost(
      post({
        text: "[Go](https://old.com)",
        plainText: "Go https://old.com",
        formattedHtml: '<a href="https://old.com">Go</a>',
      }),
      NEW,
    );
    expect(result.post.plainText).toBe(`Go ${NEW}`);
    expect(result.post.formattedHtml).toBe(`<a href="${NEW}">Go</a>`);
    expect(result.replacedCount).toBe(1);
  });

  it("replaces button URLs and keeps button text, style and non-link buttons", () => {
    const result = replaceAllLinksInPost(
      post({
        text: "no links here",
        buttonRows: [
          [
            { text: "Join", url: "https://t.me/old", style: "primary" },
            { text: "Site", url: "https://example.com/p?q=1", style: "default" },
          ],
          [{ text: "Profile", url: "tg://user?id=1", style: "default" }],
        ],
      }),
      NEW,
    );
    expect(result.post.buttonRows).toEqual([
      [
        { text: "Join", url: NEW, style: "primary" },
        { text: "Site", url: NEW, style: "default" },
      ],
      [{ text: "Profile", url: "tg://user?id=1", style: "default" }],
    ]);
    expect(result.replacedCount).toBe(2);
  });

  it("replaces t.me links with and without scheme and telegram.me", () => {
    const result = replaceAllLinksInPost(
      post({
        text: "https://t.me/+abc, t.me/chan/12 and telegram.me/other.",
      }),
      NEW,
    );
    expect(result.post.text).toBe(`${NEW}, ${NEW} and ${NEW}.`);
  });

  it("keeps trailing punctuation and markdown emphasis out of the replaced URL", () => {
    const result = replaceAllLinksInPost(
      post({ text: "See https://a.com/x. **https://b.com** (https://c.com)!" }),
      NEW,
    );
    expect(result.post.text).toBe(`See ${NEW}. **${NEW}** (${NEW})!`);
  });

  it("does not touch custom emoji, time, post references, mentions or e-mail", () => {
    const text =
      "![😀](tg://emoji?id=5) [time](tg://time?unix=1) [p](tg-post:abc) @channel mail@x.com";
    const result = replaceAllLinksInPost(post({ text }), NEW);
    expect(result.post.text).toBe(text);
    expect(result.replacedCount).toBe(0);
  });

  it("replaces the legacy invite placeholder in text and buttons", () => {
    const result = replaceAllLinksInPost(
      post({
        text: "Join {{invite_link}}",
        buttonRows: [[{ text: "Go", url: "{{invite_link}}", style: "default" }]],
      }),
      NEW,
    );
    expect(result.post.text).toBe(`Join ${NEW}`);
    expect(result.post.buttonRows[0][0].url).toBe(NEW);
    expect(result.replacedCount).toBe(2);
  });

  it("replaces deep links for resolve and join", () => {
    const result = replaceAllLinksInPost(
      post({ text: "tg://resolve?domain=chan and tg://join?invite=abc" }),
      NEW,
    );
    expect(result.post.text).toBe(`${NEW} and ${NEW}`);
  });

  it("replaces a URL that contains balanced parentheses as a whole", () => {
    const result = replaceAllLinksInPost(
      post({
        text: "[wiki](https://en.wikipedia.org/wiki/Foo_(bar)) and https://a.com/x_(1).",
        buttonRows: [
          [{ text: "W", url: "https://en.wikipedia.org/wiki/Foo_(bar)", style: "default" }],
        ],
      }),
      NEW,
    );
    expect(result.post.text).toBe(`[wiki](${NEW}) and ${NEW}.`);
    expect(result.post.buttonRows[0][0].url).toBe(NEW);
  });

  it("replaces a URL with nested parentheses as a whole", () => {
    const result = replaceAllLinksInPost(
      post({ text: "https://example.com/Foo_(bar_(baz)) end" }),
      NEW,
    );
    expect(result.post.text).toBe(`${NEW} end`);
  });

  it("counts a link that exists only in an HTML href", () => {
    const result = replaceAllLinksInPost(
      post({
        text: "[a](https://one.com)",
        formattedHtml:
          '<a href="https://one.com">a</a><a href="https://hidden.com">b</a>',
      }),
      NEW,
    );
    expect(result.replacedCount).toBe(2);
    expect(result.post.formattedHtml).not.toContain("hidden.com");
  });

  it("escapes single quotes so a single-quoted href stays intact", () => {
    const result = replaceAllLinksInPost(
      post({ text: "x", formattedHtml: "<a href='https://old.example'>go</a>" }),
      "https://example.com/a'b",
    );
    expect(result.post.formattedHtml).toBe(
      "<a href='https://example.com/a&#39;b'>go</a>",
    );
  });

  it("returns an unchanged post for a post without links", () => {
    const original = post({
      text: "Plain **bold** text",
      plainText: "Plain bold text",
      formattedHtml: "<b>bold</b>",
      buttonRows: [],
    });
    const result = replaceAllLinksInPost(original, NEW);
    expect(result.post).toEqual(original);
    expect(result.replacedCount).toBe(0);
  });

  it("supports repeated replacements: the last link wins everywhere", () => {
    const first = replaceAllLinksInPost(
      post({
        text: "Join https://old.com",
        buttonRows: [[{ text: "Go", url: "https://old.com", style: "default" }]],
      }),
      "https://first.com/a",
    );
    const second = replaceAllLinksInPost(first.post, "https://second.com/b");
    expect(second.post.text).toBe("Join https://second.com/b");
    expect(second.post.buttonRows[0][0].url).toBe("https://second.com/b");
    expect(second.replacedCount).toBe(2);
  });

  it("is stable when the new link equals the current one", () => {
    const original = post({ text: `Join ${NEW}` });
    expect(replaceAllLinksInPost(original, NEW).post.text).toBe(`Join ${NEW}`);
  });

  it("does not mutate the input post", () => {
    const original = post({
      text: "https://old.com",
      buttonRows: [[{ text: "Go", url: "https://old.com", style: "default" }]],
    });
    const snapshot = JSON.stringify(original);
    replaceAllLinksInPost(original, NEW);
    expect(JSON.stringify(original)).toBe(snapshot);
  });
});

describe("listPostLinks", () => {
  it("lists distinct links of the text and the buttons in order", () => {
    expect(
      listPostLinks(
        post({
          text: "https://a.com and https://a.com and t.me/b",
          buttonRows: [[{ text: "G", url: "https://c.com", style: "default" }]],
        }),
      ),
    ).toEqual(["https://a.com", "t.me/b", "https://c.com"]);
  });

  it("returns an empty list for a post without links", () => {
    expect(listPostLinks(post({ text: "hello" }))).toEqual([]);
  });
});

describe("normalizeReplacementLink", () => {
  it("accepts https and http links and trims spaces", () => {
    expect(normalizeReplacementLink("  https://t.me/+abc ")).toBe(
      "https://t.me/+abc",
    );
    expect(normalizeReplacementLink("http://example.com/a")).toBe(
      "http://example.com/a",
    );
  });

  it("adds https to a bare t.me or domain link", () => {
    expect(normalizeReplacementLink("t.me/channel")).toBe("https://t.me/channel");
    expect(normalizeReplacementLink("example.com/x")).toBe(
      "https://example.com/x",
    );
  });

  it("encodes parentheses that would break a markdown link", () => {
    expect(normalizeReplacementLink("https://a.com/x_(1)")).toBe(
      "https://a.com/x_%281%29",
    );
  });

  it("rejects empty values, spaces, other schemes and hosts without a dot", () => {
    for (const value of [
      "",
      "  ",
      "not a link",
      "javascript://x.y/z",
      "ftp://a.com",
      "localhost",
    ])
      expect(normalizeReplacementLink(value)).toBeNull();
  });
});
