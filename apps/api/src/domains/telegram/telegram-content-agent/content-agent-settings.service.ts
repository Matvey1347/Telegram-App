import { ConflictException, Injectable } from '@nestjs/common';
import { type AgentChange, Prisma } from '@prisma/client';
import { isDeepStrictEqual } from 'node:util';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  type AgentRunContext,
  type AgentRunResult,
  AgentStoppedError,
} from '../../operations/agents/agent-registry';
import { TelegramAiPostingContentModelService } from '../telegram-channels/telegram-ai-posting-content-model.service';
import { writeTelegramAiPostingSettingsVersion } from '../telegram-channels/telegram-ai-posting-settings-version.store';
import {
  applyProposal,
  assertFrameUntouched,
  changedSince,
  type RubricChange,
  type RubricProposal,
  undoChange,
} from './content-agent-guard';

type Configuration = Record<string, unknown>;
type Tx = Prisma.TransactionClient;
type Settings = {
  id: string;
  configuration: Configuration;
  configurationVersion: number;
  autopilotEnabled: boolean;
};
type Scope = { workspaceId: string; channelId: string };

export type ContentAgentCycle = {
  /** The settings the plan was made for. */
  planned: Configuration;
  tests: {
    changeId: string;
    decision: 'KEEP' | 'REVERT';
    outcome: string;
  }[];
  changes: { proposal: RubricProposal; title: string }[];
  result: AgentRunResult;
};

export const CONTENT_AGENT = 'content';
const TIMEOUT = { timeout: 20_000 };
const CHANGED_SINCE =
  'Рубрику с тех пор изменили вручную, поэтому она осталась как есть';

/** The only place where the agent writes channel settings: rubrics, always as a new version. */
@Injectable()
export class ContentAgentSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly contentModel: TelegramAiPostingContentModelService,
  ) {}

  /** The whole week at once: ends of tests, new tests and the report, or nothing. */
  async commit(context: AgentRunContext, cycle: ContentAgentCycle) {
    const scope = {
      workspaceId: context.workspaceId,
      channelId: context.subjectKey,
    };
    await this.prisma.$transaction(async (tx) => {
      await context.assertActive(tx);
      const settings = await this.lock(tx, scope);
      if (!settings.autopilotEnabled) throw new AgentStoppedError('ONE');
      // The owner has edited the settings meanwhile: the retry plans on the new ones.
      if (!isDeepStrictEqual(settings.configuration, cycle.planned))
        throw new Error('CONTENT_AGENT_SETTINGS_CHANGED');
      let configuration = settings.configuration;
      for (const { changeId, decision, outcome } of cycle.tests)
        configuration = await this.close(
          tx,
          await tx.agentChange.findUniqueOrThrow({ where: { id: changeId } }),
          configuration,
          { undo: decision === 'REVERT', outcome, userId: null },
        );
      const applied = cycle.changes.map(({ proposal, title }) => {
        const next = applyProposal(configuration, proposal);
        configuration = next.configuration;
        return { proposal, title, change: next.change };
      });
      const version = await this.write(tx, scope, settings, configuration);
      for (const { proposal, title, change } of applied)
        await tx.agentChange.create({
          data: {
            workspaceId: scope.workspaceId,
            runId: context.runId,
            agentKey: CONTENT_AGENT,
            subjectKey: scope.channelId,
            kind: proposal.kind,
            title: title.slice(0, 200),
            reason: proposal.hypothesis.slice(0, 2000),
            evidence: proposal.evidence,
            before: change.before
              ? (change.before as unknown as Prisma.InputJsonObject)
              : Prisma.DbNull,
            after: change.after,
            status: 'TESTING',
            settingsVersion: version,
          },
        });
      await context.complete(tx, cycle.result);
    }, TIMEOUT);
  }

  /** One click of the owner. Works for a kept change too. */
  async revert(workspaceId: string, changeId: string, userId: string) {
    await this.prisma.$transaction(async (tx) => {
      const where = { id: changeId, workspaceId, agentKey: CONTENT_AGENT };
      const found = await tx.agentChange.findFirst({ where });
      if (!found) throw new ConflictException('AGENT_CHANGE_NOT_FOUND');
      const scope = { workspaceId, channelId: found.subjectKey };
      const settings = await this.lock(tx, scope);
      // Read again under the lock: a second click waits here and must see the first.
      const change = await tx.agentChange.findFirstOrThrow({ where });
      const configuration = await this.close(
        tx,
        change,
        settings.configuration,
        { undo: true, outcome: 'Отменено вручную', userId },
      );
      await this.write(tx, scope, settings, configuration);
    }, TIMEOUT);
  }

  /** Ends one change and returns the settings after it. Work done by people is never undone. */
  private async close(
    tx: Tx,
    change: AgentChange,
    configuration: Configuration,
    end: { undo: boolean; outcome: string; userId: string | null },
  ): Promise<Configuration> {
    if (change.status === 'REVERTED')
      throw new ConflictException('AGENT_CHANGE_ALREADY_REVERTED');
    const rubric = change as unknown as RubricChange;
    const edited = end.undo && changedSince(configuration, rubric.after);
    const undo = end.undo && !edited;
    await tx.agentChange.update({
      where: { id: change.id },
      data: {
        status: undo ? 'REVERTED' : 'KEPT',
        outcome: edited ? CHANGED_SINCE : end.outcome.slice(0, 1000),
        decidedAt: new Date(),
        ...(undo ? { revertedByUserId: end.userId } : {}),
      },
    });
    return undo ? undoChange(configuration, rubric) : configuration;
  }

  private async lock(tx: Tx, scope: Scope): Promise<Settings> {
    // The same lock as the settings form, so neither overwrites the other.
    await acquirePostgresTransactionLock(
      tx,
      `ai-posting-structure:${scope.workspaceId}:${scope.channelId}`,
    );
    await tx.$queryRaw`SELECT id FROM "TelegramAiPostingSettings"
      WHERE "telegramChannelId" = ${scope.channelId} FOR UPDATE`;
    const settings = await tx.telegramAiPostingSettings.findFirstOrThrow({
      where: {
        workspaceId: scope.workspaceId,
        telegramChannelId: scope.channelId,
      },
      select: {
        id: true,
        configuration: true,
        configurationVersion: true,
        autopilotEnabled: true,
      },
    });
    return {
      ...settings,
      configuration: (settings.configuration ?? {}) as Configuration,
    };
  }

  /** Returns the version in force; equal settings do not make a new one. */
  private async write(
    tx: Tx,
    scope: Scope,
    settings: Settings,
    configuration: Configuration,
  ) {
    const before = settings.configuration;
    if (isDeepStrictEqual(before, configuration))
      return settings.configurationVersion;
    assertFrameUntouched(before, configuration);
    const version = settings.configurationVersion + 1;
    // The form does not always store a version, and there must be something to return to.
    await tx.telegramAiPostingSettingsVersion.createMany({
      data: {
        settingsId: settings.id,
        version: settings.configurationVersion,
        configuration: before as Prisma.InputJsonObject,
        changeSource: 'system',
      },
      skipDuplicates: true,
    });
    await tx.telegramAiPostingSettings.update({
      where: { id: settings.id },
      data: {
        configuration: configuration as Prisma.InputJsonObject,
        configurationVersion: version,
      },
    });
    await writeTelegramAiPostingSettingsVersion(tx, {
      settingsId: settings.id,
      version,
      configuration: configuration as Prisma.InputJsonObject,
      changeSource: 'agent',
    });
    await this.contentModel.replace(
      tx,
      scope.workspaceId,
      scope.channelId,
      configuration,
    );
    return version;
  }
}
