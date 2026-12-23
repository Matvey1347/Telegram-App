import { telegramAiPostingDraftContext } from './telegram-ai-posting-draft-context';

describe('AI Posting compact draft context', () => {
  it('surfaces a linked older article about the named company without dropping recent history', () => {
    const publicPostUrl = 'https://t.me/test_channel/42';
    const result = telegramAiPostingDraftContext({}, {
      existingPosts: [],
      history: [
        ...Array.from({ length: 10 }, (_, index) => ({ text: `Recent article ${index}` })),
        { text: 'NVIDIA: як працює CUDA', publicPostUrl },
      ],
      sourceContexts: [],
    } as never, 'NVIDIA і NVLink Fusion');
    expect(result.history).toContain('Recent article 0');
    expect(result.history).toContain(`NVIDIA: як працює CUDA — ${publicPostUrl}`);
  });

  it('surfaces evidence for the assigned real company ahead of general sources', () => {
    const source = 'https://company.example/press/new-service';
    const contexts = [
      '[website news-1] source: https://news.example/other-company A different story.',
      '[website news-2] source: https://news.example/another-story More unrelated facts.',
      '[website news-3] source: https://news.example/third-story Still unrelated.',
      `[website assigned] source: ${source} The company launched a supported service.`,
    ];
    const result = telegramAiPostingDraftContext(
      { editorialSelection: { sphere: { name: 'Services', description: `Example: ${source}` } } },
      { existingPosts: [], history: [], sourceContexts: contexts } as never,
    );
    expect(result.evidence.split('\n')[0]).toContain(source);
    expect(result.evidence).not.toContain('third-story');
  });

  it('keeps editorial requirements and source links while bounding repeated examples and metadata', () => {
    const sample = 'Ukrainian channel sample '.repeat(1000);
    const context = telegramAiPostingDraftContext(
      {
        audience: sample,
        learningBlock: `ЧТО РАБОТАЕТ\n\nЛучшие посты:\n${sample}\n\nАнтипримеры:\n${sample}\n\nРазбивка: short`,
        rules: [{ active: true, text: 'Include a concrete example' }],
        editorialSelection: {
          sphere: { name: 'Culture', description: sample, sources: [sample] },
          rubric: { name: 'Advice', goal: 'Give one useful next step' },
          lengths: [{ name: 'Short', minCharacters: 100, maxCharacters: 500 }],
        },
      },
      {
        history: Array.from({ length: 30 }, () => ({ text: sample })),
        existingPosts: Array.from({ length: 30 }, () => ({ title: sample })),
        sourceContexts: Array.from(
          { length: 10 },
          () => `https://example.test/article ${sample}`,
        ),
      } as never,
    );
    expect(context.guidance).toContain('Include a concrete example');
    expect(context.editorial).toContain('Give one useful next step');
    expect(context.editorial).toContain('Short 100–500');
    expect(context.evidence).toContain('https://example.test/article');
    expect(context.learning).toContain('Разбивка: short');
    expect(JSON.stringify(context).length).toBeLessThan(5500);
    expect(context.learning).not.toContain('Антипримеры');
  });
});
