import sharp from 'sharp';
import { readFileSync, writeFileSync } from 'fs';
import { addTelegramAiPostingAvatarWatermark, telegramAiPostingWatermarkBounds } from './domains/telegram/telegram-channels/telegram-ai-posting-image-reference';
const S = '/private/tmp/claude-501/-Users-someoneinteresting--t3-worktrees-Telegram-App-ai-local-quality-a9e73d9d310a0699/f6286a7a-1c6d-4a93-9117-0913bab83c72/scratchpad';
const A = '/Users/someoneinteresting/.t3/userdata/attachments/mcp-5859ff3e-f76c-4a57-90c9-7e2d0f334f22-';
const OUT = process.env.EVAL_OUT ?? 'glass-zz.jpg';
it('eval', async () => {
  const avatars = JSON.parse(readFileSync(S + '/avatars.json', 'utf8')) as Record<string, string>;
  const calm = await sharp(S + '/../images/34.png').extract({ left: 700, top: 56, width: 420, height: 560 }).resize(1008, 1344).blur(2).jpeg().toBuffer();
  const flowers = await sharp(A + '7be78958-e459-4e3d-9a3f-d4645afa5993.png').extract({ left: 110, top: 24, width: 425, height: 600 }).resize(850, 1200).jpeg().toBuffer();
  const mirn = await sharp(A + '0285d1fa-a188-4f84-b8f3-3eafcbc40347.png').extract({ left: 64, top: 12, width: 1096, height: 1450 }).jpeg().toBuffer();
  const clouds = await sharp(S + '/../images/36.jpg').extract({ left: 0, top: 340, width: 470, height: 300 }).resize(1128, 720).jpeg().toBuffer();
  const photos = [calm, flowers, mirn, clouds];
  const rows: [string, 'auto' | 'light' | 'glass' | 'badge'][] = [
    ['cmtwwtdl40ah10kl9smkogmrz', 'light'],
    ['cmtzk1agp000k12rihbrl3d48', 'glass'],
    ['cmt0ev41y9z8z0lnvt3sleqsa', 'auto'],
  ];
  const tiles: Buffer[] = [];
  const T = 260;
  for (const [key, look] of rows) {
    const avatarBytes = Buffer.from(avatars[key].split(',')[1], 'base64');
    for (const photo of photos) {
      const out = await addTelegramAiPostingAvatarWatermark(photo, avatarBytes, 12, 100, 100, 100, true, look);
      const m = await sharp(out).metadata();
      const b = telegramAiPostingWatermarkBounds(m.width!, m.height!, 12, 100, 100);
      const pad = Math.round(b.ringSize * 0.25);
      const L = Math.max(0, b.left - pad), Tp = Math.max(0, b.top - pad);
      tiles.push(await sharp(out).extract({ left: L, top: Tp, width: Math.min(m.width! - L, b.ringSize + 2 * pad), height: Math.min(m.height! - Tp, b.ringSize + 2 * pad) }).resize(T, T, { fit: 'cover' }).jpeg().toBuffer());
    }
  }
  const cols = photos.length;
  const rowsN = Math.ceil(tiles.length / cols);
  writeFileSync(S + '/' + OUT, await sharp({ create: { width: T * cols, height: T * rowsN, channels: 3, background: '#fff' } }).composite(tiles.map((t, i) => ({ input: t, left: (i % cols) * T, top: Math.floor(i / cols) * T }))).jpeg().toBuffer());
});
