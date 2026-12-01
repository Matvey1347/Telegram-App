import sharp from 'sharp';
import {
  isUnletteredPostcard,
  letterTelegramAiPostingPostcard,
  matchesEmbeddedPostcardGreeting,
  usesEmbeddedPostcardGreeting,
  postcardGenerationInstruction,
  postcardImageSize,
  telegramAiPostingPostcardProfile,
} from './telegram-ai-posting-postcard';
import { upcomingPostcardOccasions } from './telegram-ai-posting-postcard-calendar';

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
    expect(postcardGenerationInstruction({ ...card, ordinal: 2 })).not.toContain(wish);
    expect(Array.from({ length: 10 }, (_, ordinal) => usesEmbeddedPostcardGreeting({ ...card, ordinal })).filter(Boolean)).toHaveLength(8);
  });

  it('alternates portrait, landscape and square cards through a full loved-channel batch', () => {
    const sizes = Array.from({ length: 10 }, (_, ordinal) => postcardImageSize({ profile: 'loved', wish, ordinal }));
    expect(sizes.filter((size) => size === '1024x1536')).toHaveLength(4);
    expect(sizes.filter((size) => size === '1536x1024')).toHaveLength(3);
    expect(sizes.filter((size) => size === '1024x1024')).toHaveLength(3);
    expect(sizes.every((size, index) => size !== sizes.at(index - 1))).toBe(true);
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
