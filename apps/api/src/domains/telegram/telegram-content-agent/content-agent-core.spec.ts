import {
  admitProposals,
  applyProposal,
  assertFrameUntouched,
  type Format,
  formatAllowed,
  type RubricProposal,
  testLimit,
  undoChange,
} from './content-agent-guard';
import {
  type AgentPost,
  type AgentRubric,
  DAY,
  rubricStats,
  type ScoredPost,
  scorePosts,
  splitPeriods,
  testVerdict,
} from './content-agent-metrics';
import { contentAgentReport } from './content-agent-report';
import { evidence } from './content-agent.worker';

const now = new Date('2026-12-22T12:00:00Z');
const daysAgo = (days: number) => new Date(now.getTime() - days * DAY);
const post = (over: Partial<AgentPost> = {}): AgentPost => ({
  messageId: 1,
  text: 'Текст',
  postDate: daysAgo(5),
  views: 100,
  reactions: 5,
  forwards: 1,
  comments: 0,
  commentsNow: 0,
  rubricId: null,
  draftedAt: null,
  ...over,
});
const rubric = (id: string, name = `Рубрика ${id}`): AgentRubric => ({
  id,
  name,
  emoji: '📝',
  description: 'Опис',
  goal: 'Мета',
  sphereId: null,
  lengthIds: [],
});
const proposal = (over: Partial<RubricProposal> = {}): RubricProposal => ({
  kind: 'ADD_RUBRIC',
  rubricId: null,
  name: 'Межі без сварки',
  emoji: '🌿',
  goal: 'Дати читачці фразу',
  description: 'Одна життєва ситуація і готова фраза',
  sphereId: null,
  lengthIds: [],
  format: 'tip',
  hypothesis: 'Полезная фраза',
  evidence: ['сильный пост'],
  ...over,
});
const rubrics = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].map((id) =>
  rubric(id, `Назва-${id}${id}${id}`),
);
const admit = (
  proposals: RubricProposal[],
  over: Partial<Parameters<typeof admitProposals>[0]> = {},
) =>
  admitProposals({
    proposals,
    rubrics,
    formats: new Map(),
    language: 'uk',
    sphereIds: [],
    lengthIds: ['short'],
    testing: new Set(),
    failedNames: [],
    ...over,
  });

describe('content agent metrics', () => {
  it('does not compare posts that are still collecting views', () => {
    const { current, previous } = splitPeriods(
      [1, 3, 29, 31, 57, 60].map((days) => post({ postDate: daysAgo(days) })),
      now,
    );
    expect(current).toHaveLength(2);
    expect(previous).toHaveLength(2);
  });

  it('caps reactions, so taps alone do not make a post better than one people read', () => {
    const usual = Array.from({ length: 5 }, () => post());
    const [tapped, read] = scorePosts([
      post({ views: 70, reactions: 500 }),
      post({ views: 200, reactions: 10 }),
      ...usual,
    ]);
    expect(read.score).toBeGreaterThan(tapped.score);
    expect(
      rubricStats(scorePosts([post({ rubricId: 'a' })])).get('a'),
    ).toMatchObject({ posts: 1 });
  });

  const posts = (count: number, score: number) =>
    Array.from({ length: count }, () => ({ ...post(), score }) as ScoredPost);
  it.each([
    [3, 0.1, 10, 'EXTEND'],
    [4, 1.1, 10, 'KEEP'],
    [4, 0.7, 10, 'REVERT'],
    [4, 0.9, 10, 'EXTEND'],
    [4, 0.95, 43, 'KEEP'],
    [4, 0.85, 43, 'REVERT'],
    [0, 0, 43, 'REVERT'],
  ])('%i posts with score %d after %i days: %s', (count, score, days, end) => {
    expect(testVerdict(posts(count, score), daysAgo(days), now).decision).toBe(
      end,
    );
  });
});

describe('content agent limits', () => {
  it('keeps one format within a third, unless the channel is made of it', () => {
    const formats = (quotes: number, tips: number): Format[] => [
      ...Array<Format>(quotes).fill('quote'),
      ...Array<Format>(tips).fill('tip'),
    ];
    expect(formatAllowed(formats(2, 7), 'quote')).toBe(true);
    expect(formatAllowed(formats(3, 6), 'quote')).toBe(false);
    // A women's magazine that is half quotes already must not get more of them.
    expect(formatAllowed(formats(5, 5), 'quote')).toBe(false);
    expect(formatAllowed(Array<Format>(9).fill('greeting'), 'greeting')).toBe(
      true,
    );
  });

  it('tests at most a fifth of the rubrics, counting tests that are still going', () => {
    expect([1, 9, 10, 14, 31].map(testLimit)).toEqual([1, 1, 2, 2, 4]);
    const ideas = [
      proposal(),
      proposal({ name: 'Гроші спокійно', format: 'list' }),
      proposal({ name: 'Ранкова опора', format: 'story' }),
    ];
    expect(admit(ideas).accepted).toHaveLength(2);
    expect(
      admit(ideas, { testing: new Set(['a']) }).accepted.map(
        ({ name }) => name,
      ),
    ).toEqual(['Межі без сварки']);
  });

  it.each([
    ['написана не на языке канала', { name: 'Ошибка — это шаг, а не ярлык' }],
    ['нет опоры на данные канала', { evidence: [] }],
    ['похожая рубрика уже есть', { name: 'Назва-aaa' }],
    ['неизвестная сфера', { sphereId: 'чужая' }],
    ['неизвестная длина', { lengthIds: ['чужая'] }],
    ['рубрики нет', { kind: 'EDIT_RUBRIC' as const, rubricId: 'zzz' }],
  ])('refuses: %s', (reason, over) => {
    expect(admit([proposal(over)]).rejected).toEqual([
      expect.objectContaining({ reason }),
    ]);
  });

  it('does not try again what has already failed', () => {
    expect(
      admit([proposal()], { failedNames: ['Межі без сварки щодня'] }).accepted,
    ).toEqual([]);
  });
});

describe('content agent changes', () => {
  const settings = {
    audience: 'Жінки',
    topic: 'Психологія',
    style: 'Теплий',
    rubrics: [rubric('a'), rubric('b')],
  };

  it('changes rubrics only and undoes one change without touching later edits', () => {
    const { configuration, change } = applyProposal(settings, proposal());
    expect(() => assertFrameUntouched(settings, configuration)).not.toThrow();
    const later = {
      ...configuration,
      style: 'Новий стиль',
      rubrics: [...(configuration.rubrics as AgentRubric[]), rubric('own')],
    };
    expect(undoChange(later, change)).toEqual({
      ...settings,
      style: 'Новий стиль',
      rubrics: [rubric('a'), rubric('b'), rubric('own')],
    });
  });

  it('edits only the text of a rubric and restores it', () => {
    const { configuration, change } = applyProposal(
      settings,
      proposal({ kind: 'EDIT_RUBRIC', rubricId: 'a', name: 'Інша назва' }),
    );
    expect((configuration.rubrics as AgentRubric[])[0]).toMatchObject({
      id: 'a',
      name: 'Рубрика a',
      goal: 'Дати читачці фразу',
    });
    expect(undoChange(configuration, change)).toEqual(settings);
  });

  it.each(['audience', 'topic', 'style'])('never lets %s change', (field) => {
    expect(() =>
      assertFrameUntouched(settings, { ...settings, [field]: 'Цитати' }),
    ).toThrow('CONTENT_AGENT_FRAME_CHANGED');
  });
});

describe('content agent report', () => {
  it('takes numbers from the data and drops codes the model invented', () => {
    const [best] = scorePosts([post({ views: 250, text: 'Сильний\nпост' })]);
    const data = {
      best: [best],
      worst: [],
      stats: new Map(),
      rubrics: [],
      themes: [{ theme: 'просят примеры', need: '', mentions: 4 }],
    };
    expect(evidence(['B1', 'B9', 'W1', 'R:нет', 'C1', '5000'], data)).toEqual([
      expect.stringContaining('«Сильний пост»: 250 просм.'),
      'комментарии: просят примеры (упоминаний: 4)',
    ]);
  });

  it('says plainly that the channel is falling', () => {
    const stats = {
      posts: 10,
      medianViews: 700,
      reactionsPer1k: 4,
      forwardsPer1k: 1,
      commentsPer1k: 0,
    };
    const report = contentAgentReport({
      current: stats,
      previous: { ...stats, medianViews: 1000 },
      audience: { current: { joined: 10, left: 60 }, previous: null },
      comments: { count: 0, failed: true, themes: [] },
      observations: [],
      tests: [
        {
          title: 'Новая рубрика «Тест»',
          verdict: { decision: 'REVERT', posts: 0, score: null },
        },
      ],
      changes: [],
      rejected: [],
      dryRun: false,
    });
    expect(report.summary).toBe(
      'Канал просел: обычный пост собирает на 30% меньше просмотров за первые двое суток, чем месяц назад. Подписчиков стало меньше на 50. Новых изменений нет.',
    );
    expect(JSON.stringify(report.sections)).toContain('убираю');
    expect(JSON.stringify(report.sections)).toContain('прочитать не удалось');
  });
});
