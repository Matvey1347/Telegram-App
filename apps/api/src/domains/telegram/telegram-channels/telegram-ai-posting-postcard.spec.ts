import sharp from 'sharp';
import {
  isUnletteredPostcard,
  letterTelegramAiPostingPostcard,
  matchesEmbeddedPostcardGreeting,
  usesEmbeddedPostcardGreeting,
  postcardGenerationInstruction,
  postcardImageSize,
  readStoredPostcardLettering,
  telegramAiPostingPostcardProfile,
} from './telegram-ai-posting-postcard';
import { upcomingPostcardOccasions } from './telegram-ai-posting-postcard-calendar';
import { lovedPostcardCaption, postcardHeadline } from './telegram-ai-posting-postcard-caption';

describe('AI Posting postcards', () => {
  const wish = 'Мирного й теплого вечора!';

  it('distinguishes the two channel profiles and only enables lettering where intended', () => {
    expect(telegramAiPostingPostcardProfile('💝 Листівки Привітання щодня 💝')).toBe('daily');
    expect(telegramAiPostingPostcardProfile('💌 Улюблені Листівки 💌')).toBe('loved');
    expect(telegramAiPostingPostcardProfile('Жіноча сила🍃')).toBeUndefined();
    expect(postcardGenerationInstruction({ profile: 'daily', wish, ordinal: 0 })).toContain('without letters');
    const card = { profile: 'loved', wish, ordinal: 1, watermark: { sizePercent: 12 } } as const;
    expect(postcardGenerationInstruction(card)).toContain(wish);
    expect(postcardGenerationInstruction(card)).toContain('channel watermark');
    expect(postcardGenerationInstruction(card)).toContain('unrelated fruit');
    expect(postcardGenerationInstruction(card)).toContain('mitre');
    // Real cards always carry decorative lettering; the plain overlay is only the fallback after a rejected render.
    expect(Array.from({ length: 10 }, (_, ordinal) => usesEmbeddedPostcardGreeting({ ...card, ordinal })).filter(Boolean)).toHaveLength(10);
    expect(postcardGenerationInstruction({ ...card, letteringMode: 'overlay' })).not.toContain(wish);
  });

  it('follows the channel\'s real formats: mostly portrait, some square, rare landscape', () => {
    const sizes = Array.from({ length: 10 }, (_, ordinal) => postcardImageSize({ profile: 'loved', wish, ordinal }));
    expect(sizes.filter((size) => size === '1024x1536')).toHaveLength(7);
    expect(sizes.filter((size) => size === '1024x1024')).toHaveLength(2);
    expect(sizes.filter((size) => size === '1536x1024')).toHaveLength(1);
    expect(postcardImageSize({ profile: 'daily', wish, ordinal: 3 })).toBe('1024x1024');
  });

  it.each([
    { background: '#f8f8f8', lettering: 'light' },
    { background: '#242424', lettering: 'light' },
  ])('renders $lettering letters over $background', async ({ background, lettering }) => {
    const source = await sharp({ create: { width: 600, height: 800, channels: 3, background } }).png().toBuffer();
    const outlined = await letterTelegramAiPostingPostcard(source, { profile: 'daily', wish, ordinal: 0 });
    const { data, info } = await sharp(outlined).raw().toBuffer({ resolveWithObject: true });
    const nearOpposite = data.subarray(0, Math.floor(info.height * .14) * info.width * info.channels)
      .filter((sample, index) => index % info.channels === 0 && sample > 225);
    expect(nearOpposite.length).toBeGreaterThan(200);
    expect(info.width).toBe(600);
    expect(info.height).toBe(800);
  });

  it('letters a loved card with its short greeting headline, not the whole caption', () => {
    expect(postcardHeadline('Доброго зимового ранку! Нехай день буде теплим')).toBe('Доброго зимового ранку!');
    expect(postcardHeadline('На добраніч! Солодких снів')).toBe('На добраніч!');
    expect(postcardHeadline('Нехай вечір буде тихим і теплим')).toBe('Нехай вечір буде тихим і теплим');
    expect(postcardHeadline('Привіт! Нехай день буде теплим')).toBe('Привіт! Нехай день буде теплим');
  });

  it('formats a loved caption like the channel: one bold sentence with one emoji at the end', () => {
    expect(lovedPostcardCaption('☕ Доброго ранку! Нехай день почнеться з тепла ☕', '✦'))
      .toBe('**Доброго ранку! Нехай день почнеться з тепла ☕**');
    expect(lovedPostcardCaption('На добраніч! Тихої ночі', '🌙')).toBe('**На добраніч! Тихої ночі 🌙**');
    expect(lovedPostcardCaption('Гарного дня!', '✦')).toBe('**Гарного дня! 🤍**');
    expect(lovedPostcardCaption('Мирного дня! Слава Україні 🇺🇦')).toBe('**Мирного дня! Слава Україні 🇺🇦**');
    expect(lovedPostcardCaption('1️⃣ Гарного дня! 👩🏽‍🎨')).toBe('**Гарного дня! 👩🏽‍🎨**');
    // A signature copied from the channel history never reaches the caption; the app appends the real ending.
    expect(lovedPostcardCaption('На добраніч! Тихої ночі 🌙\n\n💝 Ще більше листівок щодня: [Листівки | Привітання щодня](https://t.me/+abc)'))
      .toBe('**На добраніч! Тихої ночі 🌙**');
  });

  it('asks for rich greeting-card art with a decorative headline on loved cards', () => {
    const card = { profile: 'loved', wish: 'Доброго вечора!', ordinal: 0 } as const;
    const instruction = postcardGenerationInstruction(card);
    expect(instruction).toContain('Ukrainian greeting card');
    expect(instruction).toMatch(/calligraphy/u);
    expect(instruction).not.toContain('folded blanket or a sleeping pet');
  });

  it('lets a style from the channel library set medium, palette and lettering on loved cards', () => {
    const card = { profile: 'loved', wish: 'Доброго вечора!', ordinal: 0, styled: true } as const;
    const instruction = postcardGenerationInstruction(card);
    expect(instruction).toContain('Ukrainian greeting card');
    expect(instruction).toContain('selected visual direction');
    expect(instruction).not.toMatch(/calligraphy|glossy|Avoid muted documentary photography/u);
    expect(instruction).toContain('Доброго вечора!');
  });

  it('lets the image model letter a styled daily card in its own typeface and place instead of the shared overlay band', () => {
    const plain = { profile: 'daily', wish, ordinal: 0 } as const;
    const styled = { profile: 'daily', wish, ordinal: 0, styled: true } as const;
    expect(usesEmbeddedPostcardGreeting(plain)).toBe(false);
    expect(usesEmbeddedPostcardGreeting(styled)).toBe(true);
    // A failed lettered attempt falls back to the app overlay.
    expect(usesEmbeddedPostcardGreeting({ ...styled, letteringMode: 'overlay' })).toBe(false);
    const instruction = postcardGenerationInstruction(styled);
    expect(instruction).toContain('selected visual direction');
    expect(instruction).toContain(JSON.stringify(wish));
    expect(instruction).not.toMatch(/quiet lettering band|without letters/u);
    expect(postcardImageSize({ ...styled, ordinal: 3 })).not.toBe(postcardImageSize({ ...plain, ordinal: 3 }));
  });

  it('keeps the library style when an image of a stored loved card is regenerated', () => {
    const item = { text: '**Доброго вечора! Хай вечір буде тихим 🕯️**', cardWish: 'Доброго вечора!', postcardOrdinal: 3 };
    expect(readStoredPostcardLettering('💌 Улюблені листівки 💌', item, 0, true)?.styled).toBe(true);
    expect(readStoredPostcardLettering('💌 Улюблені листівки 💌', item, 0)?.styled).toBeUndefined();
  });

  it('only accepts artwork confirmed to have no lettering', () => {
    expect(isUnletteredPostcard({ embeddedGreeting: true, visibleGreeting: wish })).toBe(false);
    expect(isUnletteredPostcard({ embeddedGreeting: false })).toBe(false);
    expect(isUnletteredPostcard({ embeddedGreeting: false, visibleGreeting: '' })).toBe(true);
  });

  it('requires an exact Ukrainian transcription with flexible line breaks', () => {
    expect(matchesEmbeddedPostcardGreeting({ embeddedGreeting: true, visibleGreeting: 'Мирного й\nтеплого вечора!' }, wish)).toBe(true);
    expect(matchesEmbeddedPostcardGreeting({ embeddedGreeting: true, visibleGreeting: 'Мирного и теплого вечора!' }, wish)).toBe(false);
  });

  it('keeps large landscape lettering above the bottom-right watermark', async () => {
    const source = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#ffffff' } }).png().toBuffer();
    const card = { profile: 'loved', wish: 'Нехай вечір огорне тебе тишею й добрим відпочинком', ordinal: 1,
      watermark: { sizePercent: 24, xPercent: 100, yPercent: 100 } } as const;
    const lettered = await letterTelegramAiPostingPostcard(source, card);
    const { data, info } = await sharp(lettered).raw().toBuffer({ resolveWithObject: true });
    const ink: number[] = [];
    for (let y = 0; y < info.height; y++) {
      if (data.subarray(y * info.width * info.channels, (y + 1) * info.width * info.channels).some((value) => value < 70)) ink.push(y);
    }
    expect(ink.length).toBeGreaterThan(80);
    expect(ink.at(-1)).toBeLessThan(600 - 152 - 23 - 20);
  });

  it('reports movable festivities and observes the local day at UTC boundaries', () => {
    const spring = upcomingPostcardOccasions(new Date('2026-04-01T00:00:00Z'), 'Europe/Kyiv', 65);
    expect(spring).toEqual(expect.arrayContaining([
      { date: '2026-04-05', name: 'Вербна неділя' },
      { date: '2026-04-12', name: 'Великдень' },
      { date: '2026-05-10', name: 'День матері' },
      { date: '2026-05-31', name: 'Трійця' },
    ]));
    const instant = new Date('2026-12-24T22:30:00Z');
    expect(upcomingPostcardOccasions(instant, 'Europe/Kyiv', 0)).toEqual([
      { date: '2026-12-25', name: 'Різдво Христове' },
    ]);
    expect(upcomingPostcardOccasions(instant, 'America/Toronto', 0)).toEqual([
      { date: '2026-12-24', name: 'Різдвяний святвечір' },
    ]);
  });
});
