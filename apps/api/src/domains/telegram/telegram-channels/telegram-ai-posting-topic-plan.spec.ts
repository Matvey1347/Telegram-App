import {
  parseTelegramAiPostingTopics,
  readTelegramAiPostingPlannedForms,
  telegramAiPostingPlanPrompt,
  telegramAiPostingPlanRetryInstruction,
} from './telegram-ai-posting-topic-plan';

describe('AI Posting topic plan visual form', () => {
  const context = {
    editorialProfile: { language: 'Ukrainian' },
    sourceContexts: [],
    existingPosts: [],
    history: [],
  } as never;
  const selections = [{ sphere: null, parentSphere: null, rubric: null, lengths: [] }] as never;

  it('asks the planner to confirm or correct the assigned form per topic only when forms are assigned', () => {
    const assigned = telegramAiPostingPlanPrompt({}, context, '', 1, [], selections, [], ['landscape']);
    expect(assigned).toContain('{"topics":[{"topic":string,"visualForm":string}]}');
    expect(assigned).toMatch(/cannot honestly illustrate that topic/);
    const plain = telegramAiPostingPlanPrompt({}, context, '', 1, [], selections, [], []);
    expect(plain).toContain('{"topics":[string]}');
    expect(plain).not.toContain('visualForm');
  });

  it('reads the corrected forms, ignores unknown values and stays compatible with plain string topics', () => {
    const reply = JSON.stringify({ topics: [
      { topic: 'Що покласти на тарілку, щоб була енергія', visualForm: 'still-life' },
      { topic: 'Прогулянка після дощу як перезавантаження', visualForm: 'landscape' },
      { topic: 'Тема без форми', visualForm: 'pop-art' },
    ] });
    expect(readTelegramAiPostingPlannedForms(reply, 3)).toEqual(['still-life', 'landscape', undefined]);
    expect(parseTelegramAiPostingTopics(reply, 3)).toHaveLength(3);
    expect(readTelegramAiPostingPlannedForms(JSON.stringify({ topics: ['Перша тема тут', 'Друга тема тут'] }), 2)).toEqual([undefined, undefined]);
    expect(readTelegramAiPostingPlannedForms(reply, 2)).toEqual([]);
    expect(readTelegramAiPostingPlannedForms('not json', 1)).toEqual([]);
  });

  it('shows the assigned form to the planner even when no sphere, rubric or length is assigned', () => {
    const prompt = telegramAiPostingPlanPrompt({}, context, '', 1, [], selections, [], ['landscape']);
    expect(prompt).toContain('ASSIGNMENTS');
    expect(prompt).toContain('"visual":"landscape"');
  });

  it('keeps the retry correction consistent with the object shape', () => {
    const retry = telegramAiPostingPlanRetryInstruction(3);
    expect(retry).toContain('exactly 3 unique topics');
    expect(retry).toContain('JSON shape requested above');
    expect(retry).not.toContain('unique strings');
    expect(retry).not.toContain('no other keys');
  });
});
