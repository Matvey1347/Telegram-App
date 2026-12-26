import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { TelegramUserAccountStatus } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramCrmRuntimeManager } from './telegram-crm-runtime-manager.service';

/** A client without a photo is asked about in Telegram at most once per week. */
const RETRY_MS = 7 * 24 * 60 * 60_000;
const CLIENTS_PER_PASS = 20;
const TELEGRAM_LOOKUPS_PER_PASS = 3;
const TELEGRAM_PASS_INTERVAL_MS = 2 * 60_000;
const TELEGRAM_FAILURE_PAUSE_MS = 60 * 60_000;
const SETTLED_MS = 6 * 60 * 60_000;
const MEMORY_LIMIT = 5000;
const UNKNOWN_USER =
  /USERNAME_NOT_OCCUPIED|USERNAME_INVALID|No user has|Cannot find any entity/i;

export type AdvertiserPhotoClient = {
  id?: string | null;
  telegramUsername?: string | null;
  photoUrl?: string | null;
  avatarPresentation?: unknown;
};

const nick = (value?: string | null) =>
  value?.trim().replace(/^@+/, '').toLowerCase() || null;

/** Real bytes; a public `t.me/i/userpic` address may answer with no picture at all. */
const stored = (url?: string | null) => Boolean(url?.startsWith('data:image/'));

/** The photo every screen shows for a client: the linked CRM peer's, then the client's own, then a peer's public address. */
export function advertiserPhotoUrl(
  advertiser?: {
    crmPeers?: ReadonlyArray<{ photoUrl: string | null }> | null;
    telegramPhotoUrl?: string | null;
  } | null,
) {
  const peers = advertiser?.crmPeers ?? [];
  return (
    peers.find((peer) => stored(peer.photoUrl))?.photoUrl ??
    advertiser?.telegramPhotoUrl ??
    peers.find((peer) => peer.photoUrl)?.photoUrl ??
    null
  );
}

/**
 * Fills the Telegram photo of clients that were just shown without one
 * (task 9889). Work starts from a read, never from a timer: the CRM peer of
 * the same workspace with the same username first, then at most three
 * Telegram lookups per two minutes through the CRM connection. It never
 * touches the publication queue. Process memory only suppresses repeats; the
 * weekly retry lives in `telegramPhotoCheckedAt`.
 */
@Injectable()
export class TelegramAdvertiserPhotoService {
  private readonly logger = new Logger(TelegramAdvertiserPhotoService.name);
  private readonly quietUntil = new Map<
    string,
    { username: string; until: number }
  >();
  private readonly telegramAfter = new Map<string, number>();
  private readonly running = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly runtime: TelegramCrmRuntimeManager,
  ) {}

  private setQuietUntil(id: string, username: string, until: number) {
    const current = this.quietUntil.get(id);
    if (current && current.username !== username) return;
    this.quietUntil.set(id, { username, until });
  }

  /** Never awaited by the request and never fails it. */
  request(
    workspaceId: string | null | undefined,
    clients: readonly AdvertiserPhotoClient[],
  ) {
    if (!workspaceId || this.running.has(workspaceId)) return;
    const now = Date.now();
    const ids = [
      ...new Set(
        clients.flatMap((client) => {
          const username = nick(client.telegramUsername);
          if (!client.id) return [];
          if (!username) {
            this.quietUntil.delete(client.id);
            return [];
          }
          const quiet = this.quietUntil.get(client.id);
          if (quiet && quiet.username !== username)
            this.quietUntil.delete(client.id);
          return !stored(client.photoUrl) &&
            !client.avatarPresentation &&
            (this.quietUntil.get(client.id)?.until ?? 0) <= now
            ? [client.id]
            : [];
        }),
      ),
    ].slice(0, CLIENTS_PER_PASS);
    if (!ids.length) return;
    for (const client of clients) {
      const username = nick(client.telegramUsername);
      if (client.id && ids.includes(client.id) && username) {
        this.setQuietUntil(client.id, username, now + SETTLED_MS);
      }
    }
    this.running.add(workspaceId);
    void this.fill(workspaceId, ids)
      .catch(() => this.logger.warn('Client Telegram photo top-up failed.'))
      .finally(() => this.running.delete(workspaceId));
  }

  async fill(workspaceId: string, ids: string[], now = new Date()) {
    if (this.quietUntil.size > MEMORY_LIMIT) this.quietUntil.clear();
    const rows = await this.prisma.telegramAdvertiser.findMany({
      where: {
        workspaceId,
        id: { in: ids },
        avatarIconId: null,
        telegramPhotoUrl: null,
        telegramUsername: { not: null },
      },
      select: {
        id: true,
        telegramUsername: true,
        telegramPhotoCheckedAt: true,
        crmPeers: { select: { telegramUserId: true, photoUrl: true } },
      },
    });
    for (const row of rows) {
      const username = nick(row.telegramUsername);
      if (username && !this.quietUntil.has(row.id)) {
        this.setQuietUntil(row.id, username, now.getTime() + SETTLED_MS);
      }
    }
    const open = rows.filter(
      (row) => nick(row.telegramUsername) && !stored(advertiserPhotoUrl(row)),
    );
    // A username identifies the person only while no Telegram id is known.
    const nicks = [
      ...new Set(
        open.flatMap((row) =>
          row.crmPeers.length ? [] : [nick(row.telegramUsername)!],
        ),
      ),
    ];
    const peers = nicks.length
      ? await this.prisma.telegramCrmPeer.findMany({
          where: {
            workspaceId,
            photoUrl: { not: null },
            OR: nicks.map((equals) => ({
              username: { equals, mode: 'insensitive' as const },
            })),
          },
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
          select: { username: true, photoUrl: true },
        })
      : [];
    const cutoff = new Date(now.getTime() - RETRY_MS);
    const due: typeof open = [];
    for (const row of open) {
      const same = row.crmPeers.length
        ? []
        : peers.filter(
            (peer) => nick(peer.username) === nick(row.telegramUsername),
          );
      const photo = same.find((peer) => stored(peer.photoUrl))?.photoUrl;
      if (photo) await this.save(workspaceId, row, photo);
      else if (
        !row.telegramPhotoCheckedAt ||
        row.telegramPhotoCheckedAt < cutoff
      )
        due.push(row);
    }
    if (!due.length) return;
    const wait = (until: number) =>
      due.forEach((row) => {
        const username = nick(row.telegramUsername);
        if (username) this.setQuietUntil(row.id, username, until);
      });
    const after = this.telegramAfter.get(workspaceId) ?? 0;
    if (after > now.getTime()) return wait(after);
    const account = await this.prisma.telegramUserAccountIntegration.findFirst({
      where: {
        workspaceId,
        status: TelegramUserAccountStatus.connected,
        isActive: true,
        crmSyncEnabled: true,
        sessionEncrypted: { not: null },
      },
      orderBy: [{ mtprotoPublishingEnabled: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    if (!account) return;
    let next = now.getTime() + TELEGRAM_PASS_INTERVAL_MS;
    const attempted = due.slice(0, TELEGRAM_LOOKUPS_PER_PASS);
    for (const row of attempted) {
      const claimed = await this.prisma.telegramAdvertiser.updateMany({
        where: {
          id: row.id,
          workspaceId,
          telegramUsername: row.telegramUsername,
          telegramPhotoUrl: null,
          OR: [
            { telegramPhotoCheckedAt: null },
            { telegramPhotoCheckedAt: { lt: cutoff } },
          ],
        },
        data: { telegramPhotoCheckedAt: now },
      });
      if (!claimed.count) continue;
      try {
        const peer = await this.runtime.withAccountHandle(
          workspaceId,
          account.id,
          'sync',
          (handle) =>
            handle.resolvePrivatePeerReference(nick(row.telegramUsername)!, {
              requirePhoto: true,
            }),
        );
        const known = row.crmPeers.map(({ telegramUserId }) => telegramUserId);
        // Only downloaded bytes count: the public userpic address exists even when there is no photo.
        if (
          stored(peer.photoUrl) &&
          (!known.length || known.includes(peer.telegramUserId))
        ) {
          const saved = await this.save(workspaceId, row, peer.photoUrl!);
          // The CRM chat and lists read the peer: give it the real picture too.
          if (saved.count && known.length)
            await this.prisma.telegramCrmPeer.updateMany({
              where: { workspaceId, telegramUserId: peer.telegramUserId },
              data: { photoUrl: peer.photoUrl },
            });
        }
      } catch (error) {
        if (
          error instanceof BadRequestException ||
          UNKNOWN_USER.test(String((error as Error)?.message))
        )
          continue;
        await this.prisma.telegramAdvertiser.updateMany({
          where: {
            id: row.id,
            workspaceId,
            telegramUsername: row.telegramUsername,
          },
          data: { telegramPhotoCheckedAt: row.telegramPhotoCheckedAt },
        });
        next = now.getTime() + TELEGRAM_FAILURE_PAUSE_MS;
        break;
      }
    }
    this.telegramAfter.set(workspaceId, next);
    wait(next);
  }

  /** Only while the client still has the username the photo was found by. */
  private save(
    workspaceId: string,
    row: { id: string; telegramUsername: string | null },
    telegramPhotoUrl: string,
  ) {
    const { id, telegramUsername } = row;
    return this.prisma.telegramAdvertiser.updateMany({
      where: { id, workspaceId, telegramUsername, telegramPhotoUrl: null },
      data: { telegramPhotoUrl },
    });
  }
}
