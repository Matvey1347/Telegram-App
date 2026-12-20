import { telegramAiPostingEditorialSelection } from './telegram-ai-posting-editorial-selection';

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
});
