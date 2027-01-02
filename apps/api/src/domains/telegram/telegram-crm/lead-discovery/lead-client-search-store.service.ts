import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { acquirePostgresTransactionLock } from '../../../../prisma/postgres-advisory-lock';
import { PrismaService } from '../../../../prisma/prisma.service';
import {
  foundClientRecord,
  nextSearchAt,
  searchSource,
  type FoundClient,
  type FoundClientRecord,
} from './lead-client-search-input';
import { confirmedLeadClientWhere } from './lead-confirmed-identities';
import { leadHash, literalLeadLinks } from './lead-normalization';

export type { FoundClient, FoundClientRecord } from './lead-client-search-input';
/** The CRM stops qualifying leads in a workspace with more than 1000 sources. */
export const MAX_SEARCH_SOURCES = 300;
/** A found client waits for the owner's decision this long. */
const KEEP_MS = 365 * 86_400_000;
const ADDED_VIA = 'AGENT';

export type ClientSearchResult = {
  workspaceId: string;
  userId: string;
  clients: FoundClient[];
  /** New places worth checking again. */
  sources: Array<{ url: string; title: string }>;
  /** Sources looked through in this run. */
  checkedIds: string[];
  now: Date;
};

/** Keeps what the client search agent finds next to the other leads. Never writes to anyone. */
@Injectable()
export class LeadClientSearchStore {
  constructor(private readonly prisma: PrismaService) {}

  dueSources(workspaceId: string, now: Date, take: number) {
    return this.prisma.telegramLeadSource.findMany({
      where: {
        workspaceId,
        addedVia: ADDED_VIA,
        url: { not: null },
        searchNextAt: { lte: now },
        monitoringState: { not: 'DISABLED' },
      },
      orderBy: [{ searchNextAt: 'asc' }, { id: 'asc' }],
      take,
      select: { id: true, title: true, url: true },
    }) as Promise<Array<{ id: string; title: string; url: string }>>;
  }

  async save(tx: Prisma.TransactionClient, input: ClientSearchResult) {
    const { workspaceId, now } = input;
    await acquirePostgresTransactionLock(tx, `lead-discovery:${workspaceId}`);
    const fresh = await this.unknown(tx, workspaceId, input.clients);
    const sources = await this.addSources(tx, input, fresh);
    const fruitful = new Set<string>();
    const added: Array<{ id: string; record: FoundClientRecord; sourceTitle: string }> = [];
    for (const record of fresh) {
      const source = sources.get(record.source.normalizedKey);
      if (!source) continue;
      fruitful.add(source.id);
      const id = await this.addClient(tx, input, record, source.id);
      added.push({ id, record, sourceTitle: source.title });
    }
    for (const id of input.checkedIds) {
      const row = await tx.telegramLeadSource.findFirst({
        where: { id, workspaceId, addedVia: ADDED_VIA },
        select: { searchEmptyRuns: true },
      });
      if (!row) continue;
      const searchEmptyRuns = fruitful.has(id) ? 0 : row.searchEmptyRuns + 1;
      await tx.telegramLeadSource.update({
        where: { id },
        data: {
          searchCheckedAt: now,
          searchEmptyRuns,
          searchNextAt: nextSearchAt(now, searchEmptyRuns),
        },
      });
    }
    return { added, newSources: [...sources.values()].filter((source) => source.isNew) };
  }

  /** The clients nobody here has seen yet, each once. Reads only. */
  async unknown(
    db: Prisma.TransactionClient,
    workspaceId: string,
    clients: FoundClient[],
  ) {
    const records = new Map(
      clients
        .flatMap((client) => foundClientRecord(client) ?? [])
        .map((record) => [record.identityKey, record]),
    );
    const fresh: FoundClientRecord[] = [];
    for (const record of records.values())
      if (!(await this.known(db, workspaceId, record))) fresh.push(record);
    return fresh;
  }

  /** Already a lead, a client of ours, or one of our own channels. */
  private async known(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    { identityKey, person }: FoundClientRecord,
  ) {
    const [lead, client, own] = await Promise.all([
      tx.telegramLeadCandidate.findUnique({
        where: { workspaceId_identityKey: { workspaceId, identityKey } },
        select: { id: true },
      }),
      tx.telegramAdvertiser.findFirst({
        where: {
          workspaceId,
          OR: confirmedLeadClientWhere(workspaceId, [{ ...person, confirmed: true }]),
        },
        select: { id: true },
      }),
      person.type === 'TELEGRAM'
        ? tx.telegramChannel.findFirst({
            where: {
              workspaceId,
              username: { equals: person.value.slice(1), mode: 'insensitive' },
            },
            select: { id: true },
          })
        : null,
    ]);
    return Boolean(lead || client || own);
  }

  /** Sources of new clients first, then the other places, up to the workspace limit. */
  private async addSources(
    tx: Prisma.TransactionClient,
    { workspaceId, userId, sources, now }: ClientSearchResult,
    clients: FoundClientRecord[],
  ) {
    const wanted = new Map(
      [
        ...clients.map(({ source }) => ({ source, title: source.url.replace(/^https:\/\//, '') })),
        ...sources.flatMap(({ url, title }) => {
          const source = searchSource(url);
          return source ? [{ source, title: title.trim() || source.url }] : [];
        }),
      ]
        .reverse()
        .map((row) => [row.source.normalizedKey, row]),
    );
    const existing = await tx.telegramLeadSource.findMany({
      where: { workspaceId, normalizedKey: { in: [...wanted.keys()] } },
      select: { id: true, normalizedKey: true, title: true },
    });
    const result = new Map(
      existing.map((row) => [row.normalizedKey, { ...row, isNew: false }]),
    );
    let room =
      MAX_SEARCH_SOURCES -
      (await tx.telegramLeadSource.count({ where: { workspaceId, addedVia: ADDED_VIA } }));
    const ordered = [...wanted.values()].sort(
      (a, b) =>
        Number(clients.some(({ source }) => source.normalizedKey === b.source.normalizedKey)) -
        Number(clients.some(({ source }) => source.normalizedKey === a.source.normalizedKey)),
    );
    for (const { source, title } of ordered) {
      if (result.has(source.normalizedKey) || room <= 0) continue;
      room--;
      const row = await tx.telegramLeadSource.create({
        data: {
          workspaceId,
          ...source,
          title: title.slice(0, 300),
          addedVia: ADDED_VIA,
          processingReference: 'policy:client-search',
          // Telegram monitoring of a source stays the owner's decision.
          monitoringState: 'PAUSED',
          monitoringActorUserId: userId,
          searchCheckedAt: now,
          searchNextAt: nextSearchAt(now, 0),
        },
        select: { id: true, normalizedKey: true, title: true },
      });
      result.set(source.normalizedKey, { ...row, isNew: true });
    }
    return result;
  }

  private async addClient(
    tx: Prisma.TransactionClient,
    { workspaceId, now }: ClientSearchResult,
    record: FoundClientRecord,
    sourceId: string,
  ) {
    const expiresAt = new Date(now.getTime() + KEEP_MS);
    const candidate = await tx.telegramLeadCandidate.create({
      data: {
        workspaceId,
        identityKey: record.identityKey,
        title: record.title,
        niche: record.niche,
        audience: record.audience,
        productName: record.productName || null,
        sourceIds: [sourceId],
        contacts: record.contacts,
        risks: [
          'UNVERIFIED_BUSINESS_IDENTITY',
          ...(record.verified ? [] : ['CONTACT_NOT_SEEN_ON_PAGE']),
        ],
        reviewHistory: [],
        expiresAt,
      },
      select: { id: true },
    });
    const evidence = {
      candidateId: candidate.id,
      text: record.text,
      links: literalLeadLinks(record.text),
      contentHash: leadHash(record.text),
      observedAt: now,
      expiresAt,
    };
    await tx.telegramLeadObservation.upsert({
      where: {
        workspaceId_sourceId_externalMessageId: {
          workspaceId,
          sourceId,
          externalMessageId: record.messageId,
        },
      },
      update: evidence,
      create: {
        ...evidence,
        workspaceId,
        sourceId,
        externalMessageId: record.messageId,
        messageUrl: record.messageUrl,
        publishedAt: now,
        // A person decides; the paid analysis of monitored channels never takes it.
        processingStatus: 'MANUAL_REVIEW_TEXT',
      },
    });
    return candidate.id;
  }
}
