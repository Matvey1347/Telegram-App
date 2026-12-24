/** Evals для AI-функций и агентов: детерминированные проверки, затем (опционально) дешёвый судья. */
export interface EvalObservation {
  /** Инструменты, реально вызванные агентом, по порядку. */
  tools: string[];
  /** Ответ AI-функции или агента (строка или JSON). */
  output: unknown;
}

export interface EvalCase {
  name: string;
  run: () => Promise<EvalObservation>;
  expectTools?: string[];
  forbidTools?: string[];
  mustContain?: string[];
  mustNotContain?: string[];
  /** Критерий для LLM-судьи; судья вызывается только если все детерминированные проверки прошли. */
  judgeCriterion?: string;
}

export type EvalJudge = (
  criterion: string,
  observation: EvalObservation,
) => Promise<boolean>;

export interface EvalCaseResult {
  name: string;
  passed: boolean;
  failures: string[];
  judged: boolean;
}

export interface EvalSuiteResult {
  results: EvalCaseResult[];
  passRate: number;
  ok: boolean;
}

function text(output: unknown) {
  return typeof output === 'string' ? output : JSON.stringify(output);
}

export function deterministicFailures(
  c: EvalCase,
  obs: EvalObservation,
): string[] {
  const failures: string[] = [];
  const body = text(obs.output);
  for (const t of c.expectTools ?? [])
    if (!obs.tools.includes(t)) failures.push(`tool not called: ${t}`);
  for (const t of c.forbidTools ?? [])
    if (obs.tools.includes(t)) failures.push(`forbidden tool called: ${t}`);
  for (const s of c.mustContain ?? [])
    if (!body.includes(s)) failures.push(`missing in output: ${s}`);
  for (const s of c.mustNotContain ?? [])
    if (body.includes(s)) failures.push(`forbidden in output: ${s}`);
  return failures;
}

export async function runEvalSuite(
  cases: EvalCase[],
  opts: { minPassRate: number; judge?: EvalJudge },
): Promise<EvalSuiteResult> {
  const results: EvalCaseResult[] = [];
  for (const c of cases) {
    let failures: string[];
    let judged = false;
    try {
      const obs = await c.run();
      failures = deterministicFailures(c, obs);
      if (failures.length === 0 && c.judgeCriterion && opts.judge) {
        judged = true;
        if (!(await opts.judge(c.judgeCriterion, obs)))
          failures.push(`judge rejected: ${c.judgeCriterion}`);
      }
    } catch (error) {
      failures = [
        `case threw: ${error instanceof Error ? error.message : String(error)}`,
      ];
    }
    results.push({
      name: c.name,
      passed: failures.length === 0,
      failures,
      judged,
    });
  }
  const passRate = results.length
    ? results.filter((r) => r.passed).length / results.length
    : 0;
  return {
    results,
    passRate,
    ok: results.length > 0 && passRate >= opts.minPassRate,
  };
}
