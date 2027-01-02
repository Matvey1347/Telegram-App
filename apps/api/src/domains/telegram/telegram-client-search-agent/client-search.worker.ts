import { Injectable, Logger } from '@nestjs/common';
import { agentErrorCode } from '../../operations/agents/agent-run-executor.service';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  AgentStoppedError,
  type AgentRunContext,
  type AgentWorker,
} from '../../operations/agents/agent-registry';
import { LeadClientSearchStore } from '../telegram-crm/lead-discovery/lead-client-search-store.service';
import { ContactPage } from './contact-page';
import {
  CLIENT_SEARCH_PROMPT,
  checkSourcesInput,
  discoverInput,
  parseClientSearch,
  type ClientSearchReply,
} from './client-search-prompt';
import { clientSearchReport } from './client-search-report';

/** One request opens this many pages within its time. */
const DUE_SOURCES = 6;
const CHANNELS = 25;
const KNOWN = 40;
const SAVE_TIMEOUT_MS = 30_000;

/**
 * Looks for advertisers once a day: first at places where they were found before, then
 * anywhere. Its only writes are leads, their places and its own report.
 */
@Injectable()
export class ClientSearchWorker implements AgentWorker {
  private readonly logger = new Logger(ClientSearchWorker.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly store: LeadClientSearchStore,
    private readonly page: ContactPage,
  ) {}

  subjects() {
    return Promise.resolve([{ key: '', title: 'Весь сервис' }]);
  }

  async run(context: AgentRunContext) {
    const { workspaceId, userId, now, dryRun, trigger } = context;
    const [channels, due, known] = await Promise.all([
      this.channels(workspaceId),
      this.store.dueSources(workspaceId, now, DUE_SOURCES),
      this.known(workspaceId),
    ]);
    if (!channels.length) throw new Error('CLIENT_SEARCH_NO_CHANNELS');
    const scope = { now, channels };
    const ask = (input: string) =>
      context.ask({
        instructions: CLIENT_SEARCH_PROMPT,
        input,
        parse: parseClientSearch,
      });
    // One after another: posting shares the subscription and keeps its free slots.
    const replies: ClientSearchReply[] = [];
    if (due.length)
      replies.push(
        await ask(checkSourcesInput(scope, due.map(({ url }) => url))),
      );
    let discovered = true;
    try {
      replies.push(await ask(discoverInput(scope, known)));
    } catch (error) {
      // What the known places gave is paid for already, so it is kept.
      if (!replies.length || error instanceof AgentStoppedError) throw error;
      discovered = false;
      this.logger.warn(`Search for new places failed: ${agentErrorCode(error)}`);
    }
    const clients = await Promise.all(
      replies
        .flatMap((reply) => reply.clients)
        .map(async (client) => ({
          ...client,
          verified: await this.page.shows(client.pageUrl, client.contact),
        })),
    );
    const sources = replies.flatMap((reply) => reply.sources);
    const report = (
      found: Parameters<typeof clientSearchReport>[0]['clients'],
      newSources: Array<{ title: string }>,
    ) =>
      clientSearchReport(
        {
          clients: found,
          newSources,
          checkedSources: due.length,
          discovered,
          preview: dryRun,
        },
        trigger !== 'MANUAL',
      );
    if (dryRun) {
      const fresh = await this.store.unknown(this.prisma, workspaceId, clients);
      return report(
        fresh.map((record) => ({ record, sourceTitle: record.source.url })),
        [],
      );
    }
    return this.prisma.$transaction(
      async (tx) => {
        await context.assertActive(tx);
        const saved = await this.store.save(tx, {
          workspaceId,
          userId,
          clients,
          sources,
          checkedIds: due.map(({ id }) => id),
          now,
        });
        const result = report(saved.added, saved.newSources);
        await context.complete(tx, result);
        return result;
      },
      { timeout: SAVE_TIMEOUT_MS },
    );
  }

  private channels(workspaceId: string) {
    return this.prisma.telegramChannel.findMany({
      where: { workspaceId, isActive: true, archivedAt: null },
      orderBy: [
        { currentSubscribersCount: { sort: 'desc', nulls: 'last' } },
        { id: 'asc' },
      ],
      take: CHANNELS,
      select: { title: true, niche: true, language: true },
    });
  }

  private async known(workspaceId: string) {
    const [sources, clients] = await Promise.all([
      this.prisma.telegramLeadSource.findMany({
        where: { workspaceId, url: { not: null } },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: KNOWN,
        select: { url: true },
      }),
      this.prisma.telegramLeadCandidate.findMany({
        where: { workspaceId },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: KNOWN,
        select: { title: true },
      }),
    ]);
    return {
      sources: sources.flatMap(({ url }) => url ?? []),
      clients: clients.map(({ title }) => title),
    };
  }
}
