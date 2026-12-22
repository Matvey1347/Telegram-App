import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import { PrismaService } from '../../../prisma/prisma.service';
import type { AgentRunContext } from '../../operations/agents/agent-registry';
import { TelegramAiPostingContentModelService } from '../telegram-channels/telegram-ai-posting-content-model.service';
import { writeTelegramAiPostingSettingsVersion } from '../telegram-channels/telegram-ai-posting-settings-version.store';
import { configurationRubrics } from './content-agent-data.service';
import type { AgentRubric } from './content-agent-metrics';
import {
  applyProposal,
  assertFrameUntouched,
  type RubricChange,
  type RubricProposal,
  undoChange,
} from './content-agent-guard';

type Configuration = Record<string, unknown>;
type Tx = Prisma.TransactionClient;

export const CONTENT_AGENT = 'content';
const TIMEOUT = { timeout: 20_000 };

/** The only place where the agent writes channel settings: rubrics, always as a new version. */
@Injectable()
export class ContentAgentSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly contentModel: TelegramAiPostingContentModelService,
  ) {}

  async apply(
    context: AgentRunContext,
    proposal: RubricProposal,
    title: string,
  ) {
    const scope = {
      workspaceId: context.workspaceId,
      channelId: context.subjectKey,
    };
    return this.prisma.$transaction(async (tx) => {
      await context.assertActive(tx);
      const { value: change, version } = await this.write(
        tx,
        scope,
        (current) => {
          const { configuration, change } = applyProposal(current, proposal);
          return { configuration, value: change };
        },
      );
      return tx.agentChange.create({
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
    }, TIMEOUT);
  }

  /** The test ended: keep the rubric, or take it back unless the owner has edited it since. */
  async finish(
    context: AgentRunContext,
    changeId: string,
    decision: 'KEEP' | 'REVERT',
    outcome: string,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await context.assertActive(tx);
      const edited =
        decision === 'REVERT' && (await this.ownerEdited(tx, changeId));
      if (decision === 'REVERT' && !edited)
        await this.undo(tx, changeId, outcome, null);
      else
        await tx.agentChange.updateMany({
          where: { id: changeId, status: 'TESTING' },
          data: {
            status: 'KEPT',
            outcome: edited
              ? 'Вы изменили эту рубрику сами, поэтому агент её больше не трогает'
              : outcome.slice(0, 1000),
            decidedAt: new Date(),
          },
        });
    }, TIMEOUT);
  }

  /** One click of the owner. Works for a kept change too. */
  async revert(workspaceId: string, changeId: string, userId: string) {
    await this.prisma.$transaction(
      (tx) => this.undo(tx, changeId, 'Отменено вручную', userId, workspaceId),
      TIMEOUT,
    );
  }

  private async ownerEdited(tx: Tx, changeId: string) {
    const change = await tx.agentChange.findUniqueOrThrow({
      where: { id: changeId },
    });
    const settings = await tx.telegramAiPostingSettings.findFirstOrThrow({
      where: {
        workspaceId: change.workspaceId,
        telegramChannelId: change.subjectKey,
      },
      select: { configuration: true },
    });
    const after = change.after as unknown as AgentRubric;
    const today = configurationRubrics(
      settings.configuration as Configuration,
    ).find(({ id }) => id === after.id);
    return Boolean(
      today &&
      (today.name !== after.name ||
        today.goal !== after.goal ||
        today.description !== after.description),
    );
  }

  private async undo(
    tx: Tx,
    changeId: string,
    outcome: string,
    userId: string | null,
    workspaceId?: string,
  ) {
    const change = await tx.agentChange.findFirst({
      where: { id: changeId, workspaceId, agentKey: CONTENT_AGENT },
    });
    if (!change) throw new ConflictException('AGENT_CHANGE_NOT_FOUND');
    const marked = await tx.agentChange.updateMany({
      where: { id: changeId, status: { not: 'REVERTED' } },
      data: {
        status: 'REVERTED',
        outcome: outcome.slice(0, 1000),
        decidedAt: new Date(),
        revertedByUserId: userId,
      },
    });
    if (!marked.count)
      throw new ConflictException('AGENT_CHANGE_ALREADY_REVERTED');
    await this.write(
      tx,
      { workspaceId: change.workspaceId, channelId: change.subjectKey },
      (current) => ({
        configuration: undoChange(
          current,
          change as unknown as Pick<RubricChange, 'before' | 'after'>,
        ),
        value: null,
      }),
    );
  }

  private async write<T>(
    tx: Tx,
    scope: { workspaceId: string; channelId: string },
    edit: (current: Configuration) => {
      configuration: Configuration;
      value: T;
    },
  ) {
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
      select: { id: true, configuration: true, configurationVersion: true },
    });
    const before = settings.configuration as Configuration;
    const { configuration, value } = edit(before);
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
    return { value, version };
  }
}
