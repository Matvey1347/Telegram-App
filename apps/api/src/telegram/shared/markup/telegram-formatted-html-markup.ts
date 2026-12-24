/**
 * Converts a stored `formattedHtml` to managed markup. Validation accepts any
 * tag spelling, and a raw tag left in managed text would be escaped and
 * published literally, so every tag is consumed here: known ones become markup,
 * the rest keep only their content.
 */
const TAG =
  /<(\/?)([a-z][\w-]*)((?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>=`]+))?)*)\s*\/?>/gi;
const ATTRIBUTE =
  /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>=`]+)))?/g;

const DELIMITERS: Record<string, string> = {
  b: '**',
  strong: '**',
  i: '__',
  em: '__',
  u: '++',
  ins: '++',
  s: '~~',
  strike: '~~',
  del: '~~',
  'tg-spoiler': '||',
  span: '||',
};

type Frame = { name: string; attributes: Map<string, string>; text: string };

const decode = (text: string) =>
  text.replace(
    /&(#x[0-9a-f]+|#\d+|lt|gt|quot|apos|amp);/gi,
    (entity: string, ref: string) => {
      const named = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
      if (ref[0] !== '#') return named[ref.toLowerCase() as keyof typeof named];
      const code =
        ref[1].toLowerCase() === 'x'
          ? parseInt(ref.slice(2), 16)
          : Number(ref.slice(1));
      return code <= 0x10ffff ? String.fromCodePoint(code) : entity;
    },
  );

function render(frame: Frame, parents: Frame[]) {
  const { name, attributes, text } = frame;
  const inside = (tag: string) => parents.some((item) => item.name === tag);
  if (name === 'a') {
    const href = attributes.get('href');
    if (!href) return text;
    const safe = decode(href).replace(/\(/g, '%28').replace(/\)/g, '%29');
    return `[${text}](${safe})`;
  }
  if (name === 'code' && !inside('pre'))
    return /\n/.test(text) ? `\`\`\`\n${text}\n\`\`\`` : `\`${text}\``;
  if (name === 'pre') {
    const language = attributes.get('language') ?? attributes.get('lang') ?? '';
    return `\`\`\`${language}\n${text}\`\`\``;
  }
  if (name === 'blockquote') {
    const quote = attributes.has('expandable') ? '>>' : '>';
    return text
      .split('\n')
      .map((line) => `${quote} ${line}`)
      .join('\n');
  }
  if (name === 'tg-emoji') {
    const id = attributes.get('emoji-id');
    return id ? `![${text}](tg://emoji?id=${id})` : text;
  }
  if (name === 'tg-time') {
    const unix = attributes.get('unix');
    const format = attributes.get('format');
    return unix
      ? `[${text}](tg://time?unix=${unix}${format ? `&format=${format}` : ''})`
      : text;
  }
  // A `span` is a spoiler only with a class; a repeated style adds nothing.
  const delimiter =
    name === 'span' && !attributes.has('class') ? '' : DELIMITERS[name];
  const repeated = parents.some((item) => DELIMITERS[item.name] === delimiter);
  return delimiter && text && !repeated
    ? `${delimiter}${text}${delimiter}`
    : text;
}

export function telegramFormattedHtmlToManagedMarkup(html: string) {
  const stack: Frame[] = [{ name: '', attributes: new Map(), text: '' }];
  const append = (text: string) => (stack[stack.length - 1].text += text);
  const close = () => {
    const frame = stack.pop() as Frame;
    // `<pre><code class="language-x">` carries the language on the code tag.
    const parent = stack[stack.length - 1];
    const language = frame.attributes.get('class')?.match(/language-(\S+)/);
    if (frame.name === 'code' && parent.name === 'pre') {
      if (language) parent.attributes.set('language', language[1]);
      append(frame.text);
    } else append(render(frame, stack));
  };
  let cursor = 0;
  for (const match of html.matchAll(TAG)) {
    const [tag, slash, rawName, rawAttributes] = match;
    const name = rawName.toLowerCase();
    append(decode(html.slice(cursor, match.index)));
    cursor = match.index + tag.length;
    if (name === 'br') append('\n');
    else if (!slash) {
      const attributes = new Map<string, string>();
      for (const [, key, double, single, bare] of rawAttributes.matchAll(
        ATTRIBUTE,
      ))
        attributes.set(key.toLowerCase(), double ?? single ?? bare ?? '');
      stack.push({ name, attributes, text: '' });
    } else {
      const open = stack.map((item) => item.name).lastIndexOf(name);
      if (open > 0) while (stack.length > open) close();
    }
  }
  append(decode(html.slice(cursor)));
  while (stack.length > 1) close();
  return stack[0].text;
}
