import { runEvalSuite, type EvalCase } from './eval-harness';

const base = (over: Partial<EvalCase>): EvalCase => ({
  name: 'c',
  run: () => Promise.resolve({ tools: ['a'], output: 'hello world' }),
  ...over,
});

describe('eval harness', () => {
  it('checks tools and output deterministically', async () => {
    const r = await runEvalSuite(
      [
        base({ expectTools: ['a'], mustContain: ['hello'] }),
        base({ expectTools: ['b'] }),
        base({ forbidTools: ['a'] }),
        base({ mustNotContain: ['world'] }),
      ],
      { minPassRate: 1 },
    );
    expect(r.results.map((x) => x.passed)).toEqual([true, false, false, false]);
    expect(r.passRate).toBe(0.25);
    expect(r.ok).toBe(false);
  });

  it('calls the judge only after deterministic checks pass', async () => {
    const judge = jest.fn().mockResolvedValue(true);
    await runEvalSuite(
      [
        base({ name: 'bad', mustContain: ['nope'], judgeCriterion: 'x' }),
        base({ name: 'good', judgeCriterion: 'x' }),
      ],
      { minPassRate: 0, judge },
    );
    expect(judge).toHaveBeenCalledTimes(1);
  });

  it('fails the case when the judge rejects and when a case throws', async () => {
    const r = await runEvalSuite(
      [
        base({ judgeCriterion: 'x' }),
        base({ run: async () => Promise.reject(new Error('boom')) }),
      ],
      { minPassRate: 0.5, judge: () => Promise.resolve(false) },
    );
    expect(r.results.map((x) => x.passed)).toEqual([false, false]);
    expect(r.ok).toBe(false);
  });

  it('blocks on an empty suite and passes at the threshold', async () => {
    expect((await runEvalSuite([], { minPassRate: 0 })).ok).toBe(false);
    const r = await runEvalSuite([base({}), base({ mustContain: ['zzz'] })], {
      minPassRate: 0.5,
    });
    expect(r.ok).toBe(true);
  });
});
