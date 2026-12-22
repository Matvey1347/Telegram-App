import { Injectable } from '@nestjs/common';
import type { AgentChange } from '@prisma/client';
import type {
  AgentRevertInput,
  AgentRunContext,
  AgentWorker,
} from '../../operations/agents/agent-registry';
import { PrismaService } from '../../../prisma/prisma.service';
import { ContentAgentCommentsService } from './content-agent-comments.service';
import {
  configurationLanguage,
  configurationRubrics,
  type ContentAgentChannel,
  ContentAgentDataService,
} from './content-agent-data.service';
import {
  admitProposals,
  changedSince,
  editedByPeople,
  MAX_CHANGES_PER_CYCLE,
  type RubricChange,
  type RubricProposal,
  testLimit,
  undoChange,
} from './content-agent-guard';
import {
  type AgentPost,
  type AgentRubric,
  DAY,
  MATURE_MS,
  periodStats,
  rubricStats,
  type ScoredPost,
  scorePosts,
  splitPeriods,
  TEST_MAX_DAYS,
  testVerdict,
} from './content-agent-metrics';
import {
  type CommentTheme,
  commentsPrompt,
  type Decision,
  decisionPrompt,
  framePrompt,
  parseDecision,
  parseThemes,
  parseVerdicts,
} from './content-agent-prompts';
import {
  contentAgentReport,
  type FinishedTest,
  testLine,
} from './content-agent-report';
import {
  CONTENT_AGENT,
  ContentAgentSettingsService,
} from './content-agent-settings.service';

/** Below this a week says nothing, so the agent only reports numbers. */
const MIN_POSTS = 8;

/** One channel, one week: results, comments, ends of old tests, new small tests, report. */
@Injectable()
export class ContentAgentWorker implements AgentWorker {
  constructor(
    private readonly prisma: PrismaService,
    private readonly data: ContentAgentDataService,
    private readonly comments: ContentAgentCommentsService,
    private readonly settings: ContentAgentSettingsService,
  ) {}

  subjects(workspaceId: string) {
    return this.data.channels(workspaceId);
  }

  revert({ workspaceId, changeId, userId }: AgentRevertInput) {
    return this.settings.revert(workspaceId, changeId, userId);
  }

  async run(context: AgentRunContext) {
    const { workspaceId, subjectKey: channelId, now } = context;
    const [posts, audience, before, saved] = await Promise.all([
      this.data.posts(workspaceId, channelId, now),
      this.data.audience(workspaceId, channelId, now),
      this.history(workspaceId, channelId),
      this.data.channel(workspaceId, channelId),
    ]);
    const { current, previous } = splitPeriods(posts, now);
    const tests = this.judgeTests(context, posts, before, saved.configuration);
    // Planned on what will be left after the tests: a removed rubric must not come back.
    const { channel, history } = afterTests(saved, before, tests);
    const read = await this.comments.read(workspaceId, channelId, posts, now);
    const themes = read.posts?.length
      ? await context.ask({
          ...commentsPrompt(read.posts),
          parse: (value) => parseThemes(value, read.count),
        })
      : [];
    const testing = new Set(
      history
        .filter(({ status }) => status === 'TESTING')
        .map((change) => (change.after as unknown as AgentRubric).id),
    );
    const scored = scorePosts(current);
    const plan =
      scored.length >= MIN_POSTS
        ? await this.plan(context, channel, {
            scored,
            themes,
            history,
            testing,
          })
        : { observations: [], accepted: [], rejected: [] };
    const changes = plan.accepted.map((proposal) => ({
      proposal,
      title:
        proposal.kind === 'ADD_RUBRIC'
          ? `Новая рубрика «${proposal.name}»`
          : `Правка рубрики «${channel.rubrics.find(({ id }) => id === proposal.rubricId)?.name ?? proposal.name}»`,
    }));
    const result = {
      title: channel.title,
      report: contentAgentReport({
        current: periodStats(current),
        previous: periodStats(previous),
        audience,
        comments: { count: read.count, failed: read.posts === null, themes },
        observations: plan.observations,
        tests,
        changes: changes.map(({ title, proposal }) => ({
          title,
          reason: proposal.hypothesis,
          evidence: proposal.evidence,
        })),
        rejected: plan.rejected,
        dryRun: context.dryRun,
      }),
    };
    if (!context.dryRun)
      await this.settings.commit(context, {
        planned: saved.configuration,
        tests: tests.flatMap((test) =>
          test.verdict.decision === 'EXTEND'
            ? []
            : [
                {
                  changeId: test.id,
                  decision: test.verdict.decision,
                  outcome: testLine(test),
                },
              ],
        ),
        changes,
        result,
      });
    return result;
  }

  private history(workspaceId: string, channelId: string) {
    return this.prisma.agentChange.findMany({
      where: { workspaceId, agentKey: CONTENT_AGENT, subjectKey: channelId },
      orderBy: { createdAt: 'desc' },
      take: 40,
    });
  }

  private judgeTests(
    context: AgentRunContext,
    posts: AgentPost[],
    history: AgentChange[],
    configuration: Record<string, unknown>,
  ) {
    const from = context.now.getTime() - (TEST_MAX_DAYS + 2) * DAY;
    const scored = scorePosts(
      posts.filter(({ postDate }) => {
        const time = postDate.getTime();
        return time > from && time <= context.now.getTime() - MATURE_MS;
      }),
    );
    const finished: (FinishedTest & { id: string })[] = [];
    for (const change of history.filter(({ status }) => status === 'TESTING')) {
      const after = change.after as unknown as AgentRubric;
      const verdict = testVerdict(
        scored.filter(
          (post) =>
            post.rubricId === after.id &&
            post.draftedAt !== null &&
            post.draftedAt >= change.createdAt,
        ),
        change.createdAt,
        context.now,
      );
      finished.push({
        id: change.id,
        title: change.title,
        verdict,
        edited: changedSince(configuration, after),
      });
    }
    return finished;
  }

  private async plan(
    context: AgentRunContext,
    channel: ContentAgentChannel,
    input: {
      scored: ScoredPost[];
      themes: CommentTheme[];
      history: AgentChange[];
      testing: Set<string>;
    },
  ) {
    const byScore = [...input.scored].sort((a, b) => b.score - a.score);
    const size = Math.min(6, Math.floor(byScore.length / 2));
    const best = byScore.slice(0, size);
    const worst = byScore.slice(-size).reverse();
    const stats = rubricStats(input.scored);
    const slots = Math.min(
      MAX_CHANGES_PER_CYCLE,
      testLimit(channel.rubrics.length) - input.testing.size,
    );
    const decision = await context.ask({
      ...decisionPrompt({
        channel,
        stats,
        best,
        worst,
        themes: input.themes,
        past: input.history.map(({ title, status, outcome }) => ({
          title,
          status,
          outcome: outcome ?? '',
        })),
        testing: [...input.testing],
        slots: Math.max(0, slots),
      }),
      parse: (value) => parseDecision(value, channel),
    });
    const { accepted, rejected } = admitProposals({
      proposals: decision.proposals.map((proposal) => ({
        ...proposal,
        evidence: evidence(proposal.basedOn, {
          best,
          worst,
          stats,
          rubrics: channel.rubrics,
          themes: input.themes,
        }),
      })),
      rubrics: channel.rubrics,
      formats: decision.formats,
      language: configurationLanguage(channel.configuration),
      sphereIds: channel.spheres.map(({ id }) => id),
      lengthIds: channel.lengths.map(({ id }) => id),
      testing: input.testing,
      handsOff: editedByPeople(channel.configuration, input.history),
      failedNames: input.history
        .filter(
          ({ status, kind }) => status === 'REVERTED' && kind === 'ADD_RUBRIC',
        )
        .map((change) => (change.after as unknown as AgentRubric).name),
    });
    if (!accepted.length)
      return { observations: decision.observations, accepted, rejected };
    const verdicts = await context.ask({
      ...framePrompt(channel, accepted),
      parse: parseVerdicts,
    });
    const fits: RubricProposal[] = [];
    accepted.forEach((proposal, index) => {
      const verdict = verdicts.get(index);
      if (verdict?.fits) fits.push(proposal);
      else
        rejected.push({
          name: proposal.name,
          reason: verdict?.reason || 'не подходит идее канала',
        });
    });
    return { observations: decision.observations, accepted: fits, rejected };
  }
}

/** The channel and its history as they will be once the finished tests are closed. */
function afterTests(
  saved: ContentAgentChannel,
  before: AgentChange[],
  tests: (FinishedTest & { id: string })[],
) {
  let { configuration } = saved;
  const history = before.map((change) => {
    const test = tests.find(({ id }) => id === change.id);
    if (!test || test.verdict.decision === 'EXTEND') return change;
    const rubric = change as unknown as RubricChange;
    const undo = test.verdict.decision === 'REVERT' && !test.edited;
    if (undo) configuration = undoChange(configuration, rubric);
    return {
      ...change,
      status: undo ? 'REVERTED' : 'KEPT',
      outcome: testLine(test),
    };
  });
  return {
    history,
    channel: {
      ...saved,
      configuration,
      rubrics: configurationRubrics(configuration),
    },
  };
}

/** The model names the data it used; the numbers come from the database. */
export function evidence(
  codes: Decision['proposals'][number]['basedOn'],
  data: {
    best: ScoredPost[];
    worst: ScoredPost[];
    stats: ReadonlyMap<string, { posts: number; score: number | null }>;
    rubrics: AgentRubric[];
    themes: CommentTheme[];
  },
) {
  const score = (value: number) => value.toFixed(2).replace('.', ',');
  const post = (item: ScoredPost | undefined, label: string) =>
    item &&
    `${label} «${item.text.replace(/\s+/g, ' ').trim().slice(0, 60) || 'картинка без текста'}»: ${item.views} просм., ${item.reactions} реакц., ${item.forwards} перес., оценка ${score(item.score)}`;
  const lines = [...new Set(codes)].flatMap((code) => {
    const index = Number(code.slice(1)) - 1;
    if (/^B\d+$/.test(code))
      return post(data.best[index], 'сильный пост') ?? [];
    if (/^W\d+$/.test(code))
      return post(data.worst[index], 'слабый пост') ?? [];
    if (/^C\d+$/.test(code)) {
      const theme = data.themes[index];
      return theme
        ? `комментарии: ${theme.theme} (упоминаний: ${theme.mentions})`
        : [];
    }
    const id = code.replace(/^R:/, '');
    const rubric = data.rubrics.find((item) => item.id === id);
    if (!rubric) return [];
    const result = data.stats.get(id);
    return result?.score != null
      ? `рубрика «${rubric.name}»: ${result.posts} пост., оценка ${score(result.score)}`
      : [];
  });
  return [...new Set(lines)].slice(0, 3);
}
