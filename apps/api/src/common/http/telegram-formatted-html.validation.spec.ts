import { ValidationPipe, type Type } from '@nestjs/common';
import {
  CreatePromoDto,
  UpdatePromoDto,
} from '../../domains/growth/promos/dto';
import { SaveBotAdPromoDto } from '../../domains/telegram/telegram-bot-ads/bot-ads.dto';
import { CreatePlacementManagedPostDto } from '../../domains/telegram/telegram-ad-sales/telegram-ad-sales-transaction.dto';

const pipe = new ValidationPipe({
  transform: true,
  whitelist: true,
  forbidNonWhitelisted: true,
});

const targets: [string, Type<unknown>, object][] = [
  ['promo create', CreatePromoDto, { title: 't' }],
  ['promo update', UpdatePromoDto, {}],
  ['bot ad promo', SaveBotAdPromoDto, { title: 't', text: 'x' }],
  ['ad sale post', CreatePlacementManagedPostDto, {}],
];

const allowed = [
  '<b>a</b> <strong>b</strong> <i>c</i> <em>d</em> <u>e</u> <s>f</s><br>\n2 < 3 &lt;x&gt; <- ok',
  '<a href="https://t.me/x?a=1&amp;b=2">l</a> <a href="tg://user?id=1">u</a>',
  '<a href="{{invite_link}}">join</a>',
  '<del>a</del> <ins>b</ins> <strike>c</strike>',
  '<tg-spoiler>s</tg-spoiler><span class="tg-spoiler">s</span>',
  '<tg-emoji emoji-id="5368324170671202286">👍</tg-emoji>',
  '<tg-time unix="1700000000" format="wDT">now</tg-time>',
  '<pre><code class="language-c++">x</code></pre><code>y</code>',
  '<blockquote expandable>q</blockquote><blockquote>q</blockquote>',
];

const rejected = [
  '<img src=x onerror=alert(1)>',
  '<img/src=x/onerror=alert(1)>',
  '<script>alert(1)</script>',
  '<b onclick="x()">a</b>',
  '<b style="color:red">a</b>',
  '</b onclick="x()">',
  '<del cite="x">a</del>',
  '<a href="javascript:alert(1)">a</a>',
  '<a href="java&#x73;cript:alert(1)">a</a>',
  '<a href="//evil.example">a</a>',
  '<span class="evil">a</span>',
  '<!-- c --><b>a</b>',
  '<svg onload=alert(1)',
  'x'.repeat(48_001),
];

describe.each(targets)('formattedHtml in %s', (_name, metatype, base) => {
  const run = (formattedHtml: string | null) =>
    pipe.transform({ ...base, formattedHtml }, { type: 'body', metatype });

  it.each([...allowed, null])('keeps %j unchanged', async (html) => {
    await expect(run(html)).resolves.toMatchObject({ formattedHtml: html });
  });

  it.each(rejected)('rejects %.60s', async (html) => {
    await expect(run(html)).rejects.toThrow('Bad Request');
  });
});
