import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { acquirePostgresTransactionLock } from '../../../../prisma/postgres-advisory-lock';
import { PrismaService } from '../../../../prisma/prisma.service';
import {
  COMMON_SEARCH_SOURCE_KEY,
  foundClientRecord,
  nextSearchAt,
  searchSource,
  type FoundClient,
  type FoundClientRecord,
} from './lead-client-search-input';
import { confirmedLeadClientWhere } from './lead-confirmed-identities';
import { leadHash, literalLeadLinks } from './lead-normalization';

export type { FoundClient, FoundClientRecord } from './lead-client-search-input';
export const MAX_SEARCH_SOURCES = 300;
/** The CRM stops qualifying leads in a workspace with more sources than this. */
const MAX_WORKSPACE_SOURCES = 1000;
/** A place without a single client after so many checks gives its room to a new one. */
const BARREN_RUNS = 3;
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

const placeName = (url: string) => url.replace(/^https:\/\//, '');

/** Keeps what the client search agent finds next to the other leads. Never writes to anyone. */
@Injectable()
export class LeadClientSearchStore {
  constructor(private readonly prisma: PrismaService) {}

  /** Places where clients were found come first; a third of the list stays for the rest. */
  async dueSources(workspaceId: string, now: Date, take: number) {
    const due = (observations: Prisma.TelegramLeadObservationListRelationFilter) =>
      this.prisma.telegramLeadSource.findMany({
        where: {
          workspaceId,
          addedVia: ADDED_VIA,
          url: { not: null },
          searchNextAt: { lte: now },
          monitoringState: { not: 'DISABLED' },
          observations,
        },
        orderBy: [{ searchNextAt: 'asc' }, { id: 'asc' }],
        take,
        select: { id: true, title: true, url: true },
      }) as Promise<Array<{ id: string; title: string; url: string }>>;
    const [fruitful, others] = await Promise.all([due({ some: {} }), due({ none: {} })]);
    const rest = others.slice(0, Math.max(Math.floor(take / 3), take - fruitful.length));
    return [...fruitful.slice(0, take - rest.length), ...rest];
  }

  async save(tx: Prisma.TransactionClient, input: ClientSearchResult) {
    const { workspaceId, now } = input;
    await acquirePostgresTransactionLock(tx, `lead-discovery:${workspaceId}`);
    const fresh = await this.unknown(tx, workspaceId, input.clients);
    const sources = await this.addSources(tx, input, fresh);
    const fruitful = new Set<string>();
    const added: Array<{ id: string; record: FoundClientRecord; sourceTitle: string }> = [];
    let commonId: string | undefined;
    for (const record of fresh) {
      const source = sources.get(record.source.normalizedKey);
      if (source) fruitful.add(source.id);
      // A source somebody monitors counts its posts, so a find must not land there.
      const sourceId = source?.holdsFinds
        ? source.id
        : (commonId ??= await this.commonSource(tx, input));
      const id = await this.addClient(tx, input, record, sourceId);
      added.push({ id, record, sourceTitle: source?.title ?? placeName(record.source.url) });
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
    const records = new Map<string, FoundClientRecord>();
    for (const client of clients) {
      const record = foundClientRecord(client);
      if (record && (record.verified || !records.has(record.identityKey)))
        records.set(record.identityKey, record);
    }
    const fresh: FoundClientRecord[] = [];
    for (const record of records.values())
      if (!(await this.known(db, workspaceId, record))) fresh.push(record);
    return fresh;
  }

  /** Already a lead, a client of ours, or an advertisement of our own channel. */
  private async known(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    { identityKey, person, contacts }: FoundClientRecord,
  ) {
    const channels = contacts.flatMap(({ type, value }) =>
      type === 'TELEGRAM' ? [value.slice(1)] : [],
    );
    const [lead, client, own] = await Promise.all([
      tx.telegramLeadCandidate.findFirst({
        where: {
          workspaceId,
          OR: [
            { identityKey },
            { contacts: { array_contains: [{ type: person.type, value: person.value }] } },
          ],
        },
        select: { id: true },
      }),
      tx.telegramAdvertiser.findFirst({
        where: {
          workspaceId,
          OR: confirmedLeadClientWhere(workspaceId, [{ ...person, confirmed: true }]),
        },
        select: { id: true },
      }),
      channels.length
        ? tx.telegramChannel.findFirst({
            where: { workspaceId, username: { in: channels, mode: 'insensitive' } },
            select: { id: true },
          })
        : null,
    ]);
    return Boolean(lead || client || own);
  }

  /** Places of new clients first, then the other ones, while there is room. */
  private async addSources(
    tx: Prisma.TransactionClient,
    { workspaceId, userId, sources, now }: ClientSearchResult,
    clients: FoundClientRecord[],
  ) {
    const wanted = new Map<string, { source: FoundClientRecord['source']; title: string }>();
    for (const { source } of clients)
      wanted.set(source.normalizedKey, { source, title: placeName(source.url) });
    for (const { url, title } of sources) {
      const source = searchSource(url);
      if (source && !wanted.has(source.normalizedKey))
        wanted.set(source.normalizedKey, { source, title: title.trim() || source.url });
    }
    const existing = await tx.telegramLeadSource.findMany({
      where: { workspaceId, normalizedKey: { in: [...wanted.keys()] } },
      select: {
        id: true,
        normalizedKey: true,
        title: true,
        addedVia: true,
        monitoringState: true,
      },
    });
    const result = new Map(
      existing.map(({ id, normalizedKey, title, addedVia, monitoringState }) => [
        normalizedKey,
        {
          id,
          title,
          isNew: false,
          holdsFinds: addedVia === ADDED_VIA && monitoringState !== 'ACTIVE',
        },
      ]),
    );
    const fresh = [...wanted.values()].filter(
      ({ source }) => !result.has(source.normalizedKey),
    );
    const room = await this.makeRoom(
      tx,
      workspaceId,
      fresh.length,
      existing.map(({ id }) => id),
    );
    for (const { source, title } of fresh.slice(0, room)) {
      const row = await tx.telegramLeadSource.create({
        data: {
          ...this.sourceData(workspaceId, userId),
          ...source,
          title: title.slice(0, 300),
          searchCheckedAt: now,
          searchNextAt: nextSearchAt(now, 0),
        },
        select: { id: true, title: true },
      });
      result.set(source.normalizedKey, { ...row, isNew: true, holdsFinds: true });
    }
    return result;
  }

  /** How many places may be added; the emptiest old ones make way when it is too few. */
  private async makeRoom(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    wanted: number,
    keepIds: string[],
  ) {
    const [total, mine, common] = await Promise.all([
      tx.telegramLeadSource.count({ where: { workspaceId } }),
      tx.telegramLeadSource.count({ where: { workspaceId, addedVia: ADDED_VIA } }),
      tx.telegramLeadSource.count({ where: { workspaceId, normalizedKey: COMMON_SEARCH_SOURCE_KEY } }),
    ]);
    // One row stays free for the common source, so a client never lacks a place.
    const room = Math.min(
      MAX_SEARCH_SOURCES - (mine - common),
      MAX_WORKSPACE_SOURCES - total - (1 - common),
    );
    if (room >= wanted) return wanted;
    // Never a place with finds or one somebody has connected to Telegram.
    const barren = {
      workspaceId,
      addedVia: ADDED_VIA,
      monitoringState: 'PAUSED',
      searchEmptyRuns: { gte: BARREN_RUNS },
      accountId: null,
      historyJob: null,
      autoConfig: null,
      observations: { none: {} },
    } satisfies Prisma.TelegramLeadSourceWhereInput;
    const rows = await tx.telegramLeadSource.findMany({
      where: { ...barren, id: { notIn: keepIds } },
      orderBy: [{ searchEmptyRuns: 'desc' }, { id: 'asc' }],
      take: wanted - room,
      select: { id: true },
    });
    const { count } = await tx.telegramLeadSource.deleteMany({
      where: { ...barren, id: { in: rows.map(({ id }) => id) } },
    });
    return Math.max(0, room + count);
  }

  private sourceData(workspaceId: string, userId: string) {
    return {
      workspaceId,
      addedVia: ADDED_VIA,
      processingReference: 'policy:client-search',
      // Telegram monitoring of a source stays the owner's decision.
      monitoringState: 'PAUSED',
      monitoringActorUserId: userId,
    };
  }

  private async commonSource(
    tx: Prisma.TransactionClient,
    { workspaceId, userId }: ClientSearchResult,
  ) {
    const { id } = await tx.telegramLeadSource.upsert({
      where: { workspaceId_normalizedKey: { workspaceId, normalizedKey: COMMON_SEARCH_SOURCE_KEY } },
      update: {},
      create: {
        ...this.sourceData(workspaceId, userId),
        type: 'APPROVED_EXTERNAL_SOURCE',
        normalizedKey: COMMON_SEARCH_SOURCE_KEY,
        title: 'Поиск агента',
      },
      select: { id: true },
    });
    return id;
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
