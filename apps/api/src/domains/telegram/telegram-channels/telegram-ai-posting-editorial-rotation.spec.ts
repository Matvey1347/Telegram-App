import {
  TELEGRAM_AI_POSTING_RUBRIC_WINDOW,
  telegramAiPostingChronologicalUses,
  telegramAiPostingEditorialSelection,
  telegramAiPostingEditorialStep,
} from './telegram-ai-posting-editorial-selection';

describe('AI Posting editorial rotation', () => {
  const config = {
    variedLength: true,
    spheres: [{ id: 's1', name: 'Sphere', tier: 'PRIMARY' }],
    lengths: [
      { id: 'ultra-short', name: 'Ultra', minCharacters: 0, maxCharacters: 99 },
      { id: 'short', name: 'Short', minCharacters: 100, maxCharacters: 299 },
      { id: 'medium', name: 'Medium', minCharacters: 300, maxCharacters: 699 },
      { id: 'long', name: 'Long', minCharacters: 700, maxCharacters: 1199 },
    ],
    rubrics: [
      { id: 'quote', name: 'Quote', lengthIds: ['ultra-short'] },
      { id: 'wish', name: 'Wish', lengthIds: ['ultra-short', 'short'] },
      { id: 'agree', name: 'Agree', lengthIds: ['ultra-short', 'short'] },
      { id: 'react', name: 'React', lengthIds: ['ultra-short', 'short'] },
      { id: 'talk', name: 'Talk', lengthIds: ['short'] },
      { id: 'phrase', name: 'Phrase', lengthIds: ['short'] },
      { id: 'pause', name: 'Pause', lengthIds: ['short'] },
      { id: 'case', name: 'Case', lengthIds: ['medium', 'long'] },
      { id: 'steps', name: 'Steps', lengthIds: ['medium', 'long'] },
    ],
  };

  it('cycles ultra-short, long, short, medium each day and never repeats the same ultra-short format on consecutive days', () => {
    const recent: Array<ReturnType<typeof telegramAiPostingEditorialSelection>> = [];
    const days: string[][] = [];
    for (let index = 0; index < 60; index++) {
      const selection = telegramAiPostingEditorialSelection(config, index, index, recent.slice(-12));
      recent.push(selection);
      (days[Math.floor(index / 4)] ??= []).push(`${selection.lengths[0].id}:${selection.rubric?.id}`);
    }
    for (const day of days) expect(day.map((item) => item.split(':')[0])).toEqual(['ultra-short', 'long', 'short', 'medium']);
    const morning = days.map((day) => day[0].split(':')[1]);
    for (let day = 1; day < morning.length; day++) expect(morning[day]).not.toBe(morning[day - 1]);
    // Every ultra-short format gets its turn, quotes included, but not every day.
    expect(new Set(morning)).toEqual(new Set(['quote', 'wish', 'agree', 'react']));
    expect(morning.filter((id) => id === 'quote').length).toBeLessThanOrEqual(Math.ceil(morning.length / 3) + 1);
  });

  it('keeps the configured four-format order and assigns the daily technique to medium posts', () => {
    const psychology = {
      ...config,
      sphereWeights: { s1: 100 },
      rubrics: [
        ...config.rubrics.map((rubric) => ({ ...rubric, sphereId: 's1' })),
        { id: 'technique', name: 'Прийом дня', lengthIds: ['medium'] },
      ],
      editorialRotation: [
        { lengthId: 'ultra-short' },
        { lengthId: 'medium', rubricId: 'technique' },
        { lengthId: 'short' },
        { lengthId: 'long' },
      ],
    };
    const recent: Array<ReturnType<typeof telegramAiPostingEditorialSelection>> = [];
    for (let index = 0; index < 12; index++) {
      const selection = telegramAiPostingEditorialSelection(psychology, index, index, recent);
      recent.push(selection);
      expect(selection.lengths[0].id).toBe(psychology.editorialRotation[index % 4].lengthId);
      if (index % 4 === 1) expect(selection.rubric?.id).toBe('technique');
    }
    expect(new Set(recent.filter((_, index) => index % 4 === 0).map((slot) => slot.rubric?.id)).size)
      .toBeGreaterThan(1);
  });

  it('recovers the configured image form by saved length when a retry lands at a different index', () => {
    const psychology = {
      ...config,
      editorialRotation: [
        { lengthId: 'ultra-short', visualDirection: 'abstract' },
        { lengthId: 'medium' },
      ],
    };

    const stepFor = (index: number, savedLengthId?: string) =>
      telegramAiPostingEditorialStep(psychology, index, savedLengthId);
    expect(stepFor(1, 'ultra-short')?.visualDirection).toBe('abstract');
    expect(stepFor(0, 'medium')?.visualDirection).toBeUndefined();
    expect(stepFor(0, 'removed-length')).toBeUndefined();
    expect(stepFor(0)?.visualDirection).toBe('abstract');
  });

  it('orders saved drafts and test runs oldest first, keeping publications inside a run ascending', () => {
    const inventory = [{ rubric: { id: 'inv-new' } }, { rubric: { id: 'inv-old' } }]; // newest first
    const runs = [
      { runIndex: 0, use: { rubric: { id: 'new-run-a' } } }, // newest run, publication 0
      { runIndex: 0, use: { rubric: { id: 'new-run-b' } } }, // newest run, publication 1
      { runIndex: 1, use: { rubric: { id: 'old-run-a' } } },
      { runIndex: 1, use: { rubric: { id: 'old-run-b' } } },
    ];
    expect(telegramAiPostingChronologicalUses(inventory, runs).map((item) => item.rubric.id)).toEqual([
      'inv-old', 'inv-new', 'old-run-a', 'old-run-b', 'new-run-a', 'new-run-b',
    ]);
    // The latest used format is therefore the newest one, and the picker moves away from it.
    const history = telegramAiPostingChronologicalUses([], [
      { runIndex: 0, use: { rubric: { id: 'quote' } } },
      { runIndex: 1, use: { rubric: { id: 'wish' } } },
    ]);
    expect(history.map((item) => item.rubric.id)).toEqual(['wish', 'quote']);
    const selection = telegramAiPostingEditorialSelection(config, 0, 0, history);
    expect(selection.lengths[0].id).toBe('ultra-short');
    expect(selection.rubric?.id).not.toBe('quote');
  });

  it('does not make a long-neglected format repeat for days to catch up on all-time usage', () => {
    // 50 old days without a single quote, then the full set returns.
    const withoutQuote = { ...config, rubrics: config.rubrics.filter(({ id }) => id !== 'quote') };
    const recent: Array<ReturnType<typeof telegramAiPostingEditorialSelection>> = [];
    for (let index = 0; index < 200; index++)
      recent.push(telegramAiPostingEditorialSelection(withoutQuote, index, index, recent));
    const morning: string[] = [];
    for (let index = 200; index < 248; index++) {
      const selection = telegramAiPostingEditorialSelection(config, index, index, recent);
      recent.push(selection);
      if (selection.lengths[0].id === 'ultra-short') morning.push(selection.rubric?.id ?? '');
    }
    expect(TELEGRAM_AI_POSTING_RUBRIC_WINDOW).toBeLessThanOrEqual(30);
    for (let day = 1; day < morning.length; day++) expect(morning[day]).not.toBe(morning[day - 1]);
    expect(morning.filter((id) => id === 'quote').length).toBeLessThanOrEqual(Math.ceil(morning.length / 3));
  });
});
