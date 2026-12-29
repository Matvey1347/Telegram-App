import { expect, it } from "vitest";
import { renderAdSaleInviteLink } from "../../ad-sale-invite-template";
import { restorePosts } from "./sale-post";
import { withAllPostLinks } from "./post-link";

it("rewrites all destinations twice in markup, entities, visible text and every button without disturbing emoji or lines", () => {
  const post = {
    title: "Test", imageUrls: [],
    text: "![🌟](tg://emoji?id=123) **[Join](https://site.test/a_(b))**\n\nhttps\\://t.me/\\+old\\_one t.me/other {{invite_link}}",
    plainText: "🌟 Join\n\nhttps://t.me/+old_one t.me/other {{invite_link}}",
    formattedHtml: '<tg-emoji emoji-id="123">🌟</tg-emoji> <b><a href="https://site.test/a_(b)">Join</a></b>\n\nhttps://t.me/+old_one t.me/other {{invite_link}}',
    buttonRows: [[{ text: "City", url: "https://t.me/other", style: "primary" as const, iconCustomEmojiId: "456" }],
      [{ text: "Site", url: "tg://user?id=123", style: "default" as const }]],
  };
  const first = withAllPostLinks(post, "https://t.me/+first");
  const url = "https://t.me/shop?start=1&x=2", html = url.replace("&", "&amp;");
  const next = withAllPostLinks(first, url);
  expect(next.text).toBe(`![🌟](tg://emoji?id=123) **[Join](${url})**\n\n${url} ${url} ${url}`);
  expect(next.plainText).toBe(`🌟 Join\n\n${url} ${url} ${url}`);
  expect(next.formattedHtml).toBe(`<tg-emoji emoji-id="123">🌟</tg-emoji> <b><a href="${html}">Join</a></b>\n\n${html} ${html} ${html}`);
  expect(next.buttonRows).toEqual(post.buttonRows.map(row => row.map(button => ({ ...button, url }))));
  expect(renderAdSaleInviteLink(next, "")).toEqual(next);
});

it("repairs a draft saved with the client link selected but not applied", () => {
  const draft = { text: "t.me/city t.me/+other", title: "Test", imageUrls: [], buttonRows: [],
    creativeLink: "https://t.me/+chosen", creativeFor: "buyer|saved" };
  const sale = restorePosts([{ key: "p", managedPostDraft: draft } as never]);
  expect(sale.placements[0].managedPostDraft?.text).toBe("https://t.me/+chosen https://t.me/+chosen");
});

it("keeps adjacent emoji and underline while replacing scheme-less addresses and deep links", () => {
  const post = { title: "Test", imageUrls: [], buttonRows: [],
    text: "++Канал: https://t.me/+old++ https://t.me/+old🔥 www.shop.ru [Go](example.com/x) tg://join?invite=old",
    formattedHtml: '<u>Канал: https://t.me/+old</u> https://t.me/+old🔥 www.shop.ru <a href="example.com/x">Go</a> tg://join?invite=old',
    plainText: "Канал: https://t.me/+old https://t.me/+old🔥 www.shop.ru Go tg://join?invite=old" };
  const url = "https://t.me/+new";
  expect(withAllPostLinks(post, url)).toMatchObject({
    text: `++Канал: ${url}++ ${url}🔥 ${url} [Go](${url}) ${url}`,
    plainText: `Канал: ${url} ${url}🔥 ${url} Go ${url}`,
    formattedHtml: `<u>Канал: ${url}</u> ${url}🔥 ${url} <a href="${url}">Go</a> ${url}`,
  });
});

it("keeps ordinary sentences, filenames and email addresses intact alongside real domains", () => {
  const copy = "Привет.Мы открылись. Конец фразы.Подписывайтесь john.doe@gmail.com Node.js ASP.NET Отчёт.pdf";
  const text = `${copy} example.com пример.рф [Go](example.com/x)`;
  const post = { title: "Test", imageUrls: [], buttonRows: [], text, plainText: copy, formattedHtml: copy };
  const url = "https://t.me/+new";
  expect(withAllPostLinks(post, url)).toEqual({ ...post, text: `${copy} ${url} ${url} [Go](${url})` });
});
