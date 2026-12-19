import {
  analyzePostResults,
  analyzeRetention,
  mergeInsights,
} from './content-agent-insights';

const at = (hour: number, day = 1) =>
  new Date(Date.UTC(2026, 11, day, hour, 0, 0));

describe('analyzePostResults', () => {
  it('finds the best publication hours and the media lift by median views', () => {
    const posts = [
      { postDate: at(9, 1), viewsCount: 1000, hasMedia: true },
      { postDate: at(9, 2), viewsCount: 1200, hasMedia: true },
      { postDate: at(9, 3), viewsCount: 1100, hasMedia: true },
      { postDate: at(20, 1), viewsCount: 400, hasMedia: false },
      { postDate: at(20, 2), viewsCount: 500, hasMedia: false },
      { postDate: at(20, 3), viewsCount: 450, hasMedia: false },
    ];
    const out = analyzePostResults(posts);
    expect(out.sampleSize).toBe(6);
    expect(out.bestHoursUtc[0]).toBe(9);
    expect(out.mediaLift).toBeGreaterThan(1);
  });

  it('skips posts without views and reports no hours below the minimum sample', () => {
    const out = analyzePostResults([
      { postDate: at(9), viewsCount: null, hasMedia: false },
      { postDate: at(10), viewsCount: 5, hasMedia: false },
    ]);
    expect(out.sampleSize).toBe(1);
    expect(out.bestHoursUtc).toEqual([]);
    expect(out.mediaLift).toBeNull();
  });
});

describe('mergeInsights', () => {
  it('keeps the previous best hours when the new sample is too small', () => {
    const prev = { sampleSize: 30, bestHoursUtc: [9, 10], mediaLift: 1.4 };
    const next = { sampleSize: 2, bestHoursUtc: [], mediaLift: null };
    expect(mergeInsights(prev, next)).toEqual({
      ...prev,
      sampleSize: 2,
    });
  });

  it('prefers the new insights when they are present', () => {
    const prev = { sampleSize: 30, bestHoursUtc: [9], mediaLift: 1.4 };
    const next = { sampleSize: 40, bestHoursUtc: [12], mediaLift: 1.1 };
    expect(mergeInsights(prev, next)).toEqual(next);
    expect(mergeInsights(null, next)).toEqual(next);
  });
});

describe('analyzeRetention', () => {
  const day = (d: number) => new Date(Date.UTC(2026, 11, d));
  const days = (n: number, joined: number, left: number) =>
    Array.from({ length: n }, (_, i) => [
      { date: day(i + 1), seriesLabel: 'Joined', value: joined },
      { date: day(i + 1), seriesLabel: 'Left', value: -left },
    ]).flat();

  it('returns the share of joiners lost, using absolute left values', () => {
    expect(analyzeRetention(days(10, 20, 5))).toBe(0.25);
  });

  it('returns null on a thin sample or when a day has only one side', () => {
    expect(analyzeRetention(days(3, 20, 5))).toBeNull();
    expect(analyzeRetention(days(10, 1, 1))).toBeNull();
    expect(
      analyzeRetention(days(10, 20, 5).filter((p) => p.seriesLabel !== 'Left')),
    ).toBeNull();
  });

  it('keeps the previous churn when the new run has none', () => {
    const base = { sampleSize: 5, bestHoursUtc: [9], mediaLift: null };
    expect(
      mergeInsights({ ...base, churnRatio: 0.3 }, { ...base, churnRatio: null })
        .churnRatio,
    ).toBe(0.3);
  });
});
