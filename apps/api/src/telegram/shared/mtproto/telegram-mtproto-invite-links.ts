import {
  TelegramMtprotoInviteLinkReader,
  type InviteLinkLookup,
} from './telegram-mtproto-invite-link-reader';
export type { InviteLinkLookup } from './telegram-mtproto-invite-link-reader';
import { withTelegramReadDeadline } from './telegram-publication-deadline';
import { assertExpectedTelegramSender } from './telegram-mtproto-expected-identity';
import { getTelegramFloodWaitSeconds } from './telegram-session-errors';
import type { TelegramMtprotoChannelMetadata } from './telegram-mtproto-channel-metadata';
import type { TelegramMtprotoInviteAdminReader } from './telegram-mtproto-invite-admin-reader';
import type { TelegramMtprotoAccounts } from './telegram-mtproto-account';
import type { TelegramMtprotoChannelResolution } from './telegram-mtproto-channel-resolution';
import { BadRequestException } from '@nestjs/common';
import { Api, TelegramClient } from 'telegram';
import type { TelegramInviteLinksResult } from './telegram-invite-links.types';
import { normalizeTelegramUsername } from '@api/telegram/shared/imports/telegram-import.helpers';
import { livePending } from '@api/telegram/shared/mtproto/telegram-pending-join-requests';
import {
  type ImportableTelegramEntity,
  type StoredTelegramChannelReference,
  type InviteAdminSummary,
  type ExportedInvitePayload,
  type InviteLinksProgressCallback,
  type InviteLinkLoadedCallback,
} from './telegram-mtproto-client-types';
import type { TelegramMtprotoClient } from './telegram-mtproto.client';

export type InviteLinksDependencies = {
  asImportableTelegramEntity: TelegramMtprotoChannelResolution['asImportableTelegramEntity'];
  closeClient: TelegramMtprotoClient['closeClient'];
  collectInviteLinksForAdmin: TelegramMtprotoClient['collectInviteLinksForAdmin'];
  createClient: TelegramMtprotoClient['createClient'];
  entityAccessHashValue: TelegramMtprotoClient['entityAccessHashValue'];
  entityIdToString: TelegramMtprotoChannelMetadata['entityIdToString'];
  getInviteAdminPhotoUrl: TelegramMtprotoClient['getInviteAdminPhotoUrl'];
  getInviteCreatorWithDetails: TelegramMtprotoClient['getInviteCreatorWithDetails'];
  getSelfUserWithDetails: TelegramMtprotoAccounts['getSelfUserWithDetails'];
  getTelegramErrorCode: TelegramMtprotoClient['getTelegramErrorCode'];
  inviteAdminCounts: TelegramMtprotoInviteAdminReader['inviteAdminCounts'];
  inviteAdminUserId: TelegramMtprotoInviteAdminReader['inviteAdminUserId'];
  loadChannelInviteAdminsDirectory: TelegramMtprotoClient['loadChannelInviteAdminsDirectory'];
  logInviteSyncEvent: TelegramMtprotoInviteAdminReader['logInviteSyncEvent'];
  mapInviteError: TelegramMtprotoClient['mapInviteError'];
  maxInviteLinkPages: TelegramMtprotoClient['maxInviteLinkPages'];
  rememberKnownUser: TelegramMtprotoClient['rememberKnownUser'];
  resolveInviteAdminInputUser: TelegramMtprotoClient['resolveInviteAdminInputUser'];
  resolveStoredChannel: TelegramMtprotoClient['resolveStoredChannel'];
  telegramMetadataTimeoutMs: TelegramMtprotoClient['telegramMetadataTimeoutMs'];
  telegramResolveTimeoutMs: TelegramMtprotoClient['telegramResolveTimeoutMs'];
  toBigInt: TelegramMtprotoClient['toBigInt'];
  toFiniteNumber: TelegramMtprotoClient['toFiniteNumber'];
  toTelegramDate: TelegramMtprotoClient['toTelegramDate'];
  withTimeout: TelegramMtprotoClient['withTimeout'];
};

export class TelegramMtprotoInviteLinks {
  private readonly singleLinkReader: TelegramMtprotoInviteLinkReader;
  constructor(private readonly context: InviteLinksDependencies) {
    this.singleLinkReader = new TelegramMtprotoInviteLinkReader(
      context,
      this.unwrapExportedChatInvite.bind(this),
    );
  }

  public unwrapExportedChatInvite(
    invite: unknown,
  ): ExportedInvitePayload | null {
    if (!invite || typeof invite !== 'object') {
      return null;
    }

    const raw = invite as ExportedInvitePayload;

    if (typeof raw.link === 'string' && raw.link.trim()) {
      return raw;
    }

    const nestedCandidates = [raw.newInvite, raw.invite];
    for (const candidate of nestedCandidates) {
      if (
        candidate &&
        typeof candidate === 'object' &&
        typeof (candidate as { link?: unknown }).link === 'string' &&
        String((candidate as { link?: unknown }).link || '').trim()
      ) {
        return candidate;
      }
    }

    return raw;
  }

  async getAllChannelInviteLinksInternal(
    client: TelegramClient,
    entity: ImportableTelegramEntity,
    onProgress?: InviteLinksProgressCallback,
    onInviteLinkLoaded?: InviteLinkLoadedCallback,
    createdFrom?: Date | null,
    respectFloodWait = false,
  ): Promise<TelegramInviteLinksResult> {
    const warnings: string[] = [];
    const channelTelegramId =
      this.context.entityIdToString(entity) || 'unknown';
    const selfUser = await this.context.getSelfUserWithDetails(
      client,
      await this.context.withTimeout(
        client.getMe(),
        this.context.telegramResolveTimeoutMs,
        'Telegram self lookup',
      ),
      ...(respectFloodWait ? ([true] as const) : []),
    );
    const connectedTelegramUserId = selfUser ? String(selfUser.id) : null;
    await onProgress?.({
      phase: 'discovering_invite_admins',
      message: 'Discovering invite-link creators',
    });
    const adminsResult = (await this.context.withTimeout(
      client.invoke(
        new Api.messages.GetAdminsWithInvites({ peer: entity as any }),
      ),
      this.context.telegramResolveTimeoutMs,
      'Telegram admins with invites request',
    )) as any;
    const knownUsers = new Map<string, Api.User>();
    const users = Array.isArray(adminsResult?.users) ? adminsResult.users : [];
    for (const user of users) {
      if (user instanceof Api.User) {
        this.context.rememberKnownUser(
          knownUsers,
          user,
          'GetAdminsWithInvites',
        );
      }
    }
    if (selfUser) {
      this.context.rememberKnownUser(knownUsers, selfUser, 'getMe/GetFullUser');
    }
    const adminDirectoryUsers =
      await this.context.loadChannelInviteAdminsDirectory(
        client,
        entity,
        warnings,
        ...(respectFloodWait ? ([true] as const) : []),
      );
    for (const [userId, user] of adminDirectoryUsers.entries()) {
      this.context.rememberKnownUser(knownUsers, user, 'GetParticipants');
    }

    const adminRows = Array.isArray(adminsResult?.admins)
      ? adminsResult.admins
      : [];
    const expectedTotalLinks = adminRows.reduce((sum: number, row: unknown) => {
      const counts = this.context.inviteAdminCounts(row);
      return sum + counts.active + counts.revoked;
    }, 0);
    this.context.logInviteSyncEvent('log', {
      phase: 'discovering_invite_admins',
      channelTelegramId,
      connectedTelegramUserId,
      adminRows: adminRows.length,
      expectedTotalLinks,
    });
    await onProgress?.({
      phase: 'loading_invite_links',
      message:
        expectedTotalLinks > 0
          ? `Loading invite links 0/${expectedTotalLinks}`
          : 'Loading invite links',
      stageCurrent: 0,
      stageTotal: expectedTotalLinks,
    });

    const summaries: InviteAdminSummary[] = [];
    const linksByUrl = new Map<
      string,
      TelegramInviteLinksResult['links'][number]
    >();
    const failedAdminWarningPattern = /^Admin .+ invite-link sync failed: /;
    const fallbackAdminUser =
      selfUser ?? knownUsers.values().next().value ?? null;
    let failedAdmins = 0;
    let partialPages = !Array.isArray(adminsResult?.admins);
    let attemptedAdmins = 0;
    let loadedLinksCount = 0;

    for (const row of adminRows) {
      const adminUserId = this.context.inviteAdminUserId(row);
      const counts = this.context.inviteAdminCounts(row);
      const shouldFetch = counts.active > 0 || counts.revoked > 0;
      const adminUser = adminUserId
        ? (knownUsers.get(adminUserId) ?? null)
        : null;

      if (adminUser) {
        summaries.push({
          telegramUserId: adminUserId!,
          username: normalizeTelegramUsername(adminUser.username),
          firstName: adminUser.firstName || null,
          lastName: adminUser.lastName || null,
          photoUrl: await this.context.getInviteAdminPhotoUrl(
            client,
            adminUser,
            ...(respectFloodWait ? ([true] as const) : []),
          ),
          activeLinksCount: counts.active,
          revokedLinksCount: counts.revoked,
        });
      }

      if (!shouldFetch) continue;
      attemptedAdmins += 1;
      if (!adminUserId || !adminUser) {
        failedAdmins += 1;
        warnings.push(
          `Admin ${adminUserId || 'unknown'} could not be resolved from Telegram users payload.`,
        );
        continue;
      }

      try {
        this.context.logInviteSyncEvent('log', {
          phase: 'loading_invite_links',
          channelTelegramId,
          connectedTelegramUserId,
          adminId: adminUserId,
          username: normalizeTelegramUsername(adminUser.username),
          userClass: adminUser.className,
          min: Boolean(adminUser.min),
          bot: Boolean(adminUser.bot),
          deleted: Boolean(adminUser.deleted),
          self: Boolean(adminUser.self),
          hasAccessHash: Boolean(this.context.entityAccessHashValue(adminUser)),
          accessHashType: typeof (adminUser as { accessHash?: unknown })
            .accessHash,
          accessHashCtor:
            (adminUser as { accessHash?: { constructor?: { name?: string } } })
              .accessHash?.constructor?.name ?? null,
          expectedActiveLinks: counts.active,
          expectedRevokedLinks: counts.revoked,
        });
        const inputUser = await this.context.resolveInviteAdminInputUser({
          client,
          user: adminUser,
          selfUserId: connectedTelegramUserId,
          channelTelegramId,
          connectedTelegramUserId,
          ...(respectFloodWait && { respectFloodWait }),
        });
        this.context.logInviteSyncEvent('log', {
          phase: 'loading_invite_links',
          channelTelegramId,
          connectedTelegramUserId,
          adminId: adminUserId,
          resolutionStrategy:
            inputUser instanceof Api.InputUserSelf
              ? 'self'
              : inputUser instanceof Api.InputUser
                ? 'direct_input_user'
                : ((inputUser as { className?: string }).className ??
                  'unknown'),
          inputUserClass:
            (inputUser as { className?: string }).className ?? null,
        });
        const branches = await Promise.allSettled([
          this.context.collectInviteLinksForAdmin({
            client,
            peer: entity,
            adminId: inputUser,
            adminUser,
            knownUsers,
            revoked: false,
            expectedCount: counts.active,
            createdFrom,
            warnings,
            ...(respectFloodWait && { respectFloodWait }),
            onInviteLinkLoaded: async (link) => {
              loadedLinksCount += 1;
              await onProgress?.({
                phase: 'loading_invite_links',
                message: `Loading invite links ${loadedLinksCount}/${expectedTotalLinks}`,
                stageCurrent: loadedLinksCount,
                stageTotal: expectedTotalLinks,
              });
              await onInviteLinkLoaded?.(
                link,
                loadedLinksCount,
                expectedTotalLinks,
                warnings,
              );
            },
          }),
          this.context.collectInviteLinksForAdmin({
            client,
            peer: entity,
            adminId: inputUser,
            adminUser,
            knownUsers,
            revoked: true,
            expectedCount: counts.revoked,
            createdFrom,
            warnings,
            ...(respectFloodWait && { respectFloodWait }),
            onInviteLinkLoaded: async (link) => {
              loadedLinksCount += 1;
              await onProgress?.({
                phase: 'loading_invite_links',
                message: `Loading invite links ${loadedLinksCount}/${expectedTotalLinks}`,
                stageCurrent: loadedLinksCount,
                stageTotal: expectedTotalLinks,
              });
              await onInviteLinkLoaded?.(
                link,
                loadedLinksCount,
                expectedTotalLinks,
                warnings,
              );
            },
          }),
        ]);
        const branchResult = (branch: (typeof branches)[number]) => {
          if (branch.status === 'fulfilled') return branch.value;
          if (
            respectFloodWait &&
            getTelegramFloodWaitSeconds(branch.reason) !== null
          )
            throw branch.reason;
          warnings.push(
            `Admin ${adminUserId} invite branch failed: ${this.context.getTelegramErrorCode(branch.reason).match(/^[A-Z][A-Z0-9_]{1,79}$/u)?.[0] ?? 'UNAVAILABLE'}`,
          );
          return { links: [], pagesLoaded: 0, complete: false };
        };
        const activeLinks = branchResult(branches[0]);
        const revokedLinks = branchResult(branches[1]);
        if (branches.every((branch) => branch.status === 'rejected')) {
          failedAdmins += 1;
        }
        partialPages ||= !activeLinks?.complete || !revokedLinks?.complete;
        for (const link of [...activeLinks.links, ...revokedLinks.links]) {
          linksByUrl.set(link.url, link);
        }
        this.context.logInviteSyncEvent('log', {
          phase: 'loading_invite_links',
          channelTelegramId,
          connectedTelegramUserId,
          adminId: adminUserId,
          activePagesLoaded: activeLinks.pagesLoaded,
          revokedPagesLoaded: revokedLinks.pagesLoaded,
          activeLinksLoaded: activeLinks.links.length,
          revokedLinksLoaded: revokedLinks.links.length,
          loadedLinks: activeLinks.links.length + revokedLinks.links.length,
          totalUniqueLinks: linksByUrl.size,
        });
      } catch (error) {
        if (respectFloodWait && getTelegramFloodWaitSeconds(error) !== null)
          throw error;
        failedAdmins += 1;
        const errorCode = this.context.getTelegramErrorCode(error);
        warnings.push(
          `Admin ${adminUserId} invite-link sync failed: ${errorCode}`,
        );
        this.context.logInviteSyncEvent('warn', {
          phase: 'loading_invite_links',
          channelTelegramId,
          connectedTelegramUserId,
          adminId: adminUserId,
          errorCode,
        });
      }
    }

    const shouldTryGlobalFallback =
      expectedTotalLinks > linksByUrl.size &&
      (failedAdmins > 0 || linksByUrl.size === 0) &&
      fallbackAdminUser;
    if (shouldTryGlobalFallback) {
      this.context.logInviteSyncEvent('warn', {
        phase: 'loading_invite_links',
        channelTelegramId,
        connectedTelegramUserId,
        reason: 'global_input_user_empty_fallback',
        loadedLinksCount,
        expectedTotalLinks,
        failedAdmins,
      });
      const branches = await Promise.allSettled(
        [false, true].map((revoked) =>
          this.context.collectInviteLinksForAdmin({
            client,
            peer: entity,
            adminId: new Api.InputUserEmpty(),
            adminUser: fallbackAdminUser,
            knownUsers,
            revoked,
            createdFrom,
            warnings,
            ...(respectFloodWait && { respectFloodWait }),
            expectedCount: adminRows.reduce((sum: number, row: unknown) => {
              const counts = this.context.inviteAdminCounts(row);
              return sum + (revoked ? counts.revoked : counts.active);
            }, 0),
          }),
        ),
      );
      for (const branch of branches) {
        if (branch.status === 'rejected') {
          if (
            respectFloodWait &&
            getTelegramFloodWaitSeconds(branch.reason) !== null
          )
            throw branch.reason;
          warnings.push(
            'Global invite-link fallback could not read one branch.',
          );
          continue;
        }
        for (const link of branch.value.links) {
          if (!linksByUrl.has(link.url)) {
            loadedLinksCount += 1;
            await onInviteLinkLoaded?.(
              link,
              loadedLinksCount,
              expectedTotalLinks,
              warnings,
            );
            linksByUrl.set(link.url, link);
          }
        }
      }
      const countsByCreator = new Map<
        string,
        { active: number; revoked: number }
      >();
      for (const link of linksByUrl.values()) {
        const counts = countsByCreator.get(link.telegramCreatorUserId) ?? {
          active: 0,
          revoked: 0,
        };
        counts[link.revoked ? 'revoked' : 'active'] += 1;
        countsByCreator.set(link.telegramCreatorUserId, counts);
      }
      const covered = adminRows.every((row: unknown) => {
        const expected = this.context.inviteAdminCounts(row);
        const actual = countsByCreator.get(
          this.context.inviteAdminUserId(row) ?? '',
        );
        return (
          (actual?.active ?? 0) === expected.active &&
          (actual?.revoked ?? 0) === expected.revoked
        );
      });
      if (
        covered &&
        branches.every(
          (branch) => branch.status === 'fulfilled' && branch.value.complete,
        )
      ) {
        partialPages = false;
        failedAdmins = 0;
        for (let index = warnings.length - 1; index >= 0; index -= 1) {
          if (failedAdminWarningPattern.test(warnings[index] || ''))
            warnings.splice(index, 1);
        }
      }
    }

    if (
      attemptedAdmins > 0 &&
      failedAdmins >= attemptedAdmins &&
      !linksByUrl.size
    ) {
      throw new BadRequestException(
        'Telegram invite-link sync failed for every expected administrator.',
      );
    }

    const limitedToAdmin =
      entity instanceof Api.Channel &&
      !entity.creator &&
      Boolean(entity.adminRights);
    return {
      pendingJoinRequestsCount: await livePending(
        client,
        entity,
        null,
        (request) =>
          this.context.withTimeout(
            request,
            this.context.telegramMetadataTimeoutMs,
            'Telegram pending join requests lookup',
          ),
        undefined,
        respectFloodWait,
      ),
      scope:
        limitedToAdmin ||
        failedAdmins > 0 ||
        partialPages ||
        (!createdFrom && linksByUrl.size < expectedTotalLinks)
          ? 'PARTIAL_ADMINS'
          : 'ALL_ADMINS',
      expectedTotalLinks,
      admins: summaries,
      links: [...linksByUrl.values()],
      warnings,
    };
  }

  async getAllChannelInviteLinks(params: {
    apiId: string;
    apiHash: string;
    session: string;
    channelRef?: string;
    channel?: StoredTelegramChannelReference;
    onProgress?: InviteLinksProgressCallback;
    createdFrom?: Date | null;
    readOnly?: boolean;
    expectedTelegramUserId?: string;
    signal?: AbortSignal;
  }) {
    if (
      params.readOnly &&
      (!params.channel?.telegramChatId || !params.expectedTelegramUserId)
    )
      throw new BadRequestException(
        'Read-only invite sync requires an exact Telegram sender and channel',
      );
    const run = async (client: TelegramClient) => {
      if (params.expectedTelegramUserId)
        await assertExpectedTelegramSender(
          client,
          params.expectedTelegramUserId,
        );
      const resolved = params.channel
        ? params.readOnly
          ? await this.context.resolveStoredChannel(
              client,
              params.channel,
              true,
              true,
              false,
            )
          : await this.context.resolveStoredChannel(client, params.channel)
        : null;
      const entity = resolved
        ? resolved.entity
        : await client.getEntity(params.channelRef as string);
      return this.getAllChannelInviteLinksInternal(
        client,
        this.context.asImportableTelegramEntity(entity, 'channel'),
        params.onProgress,
        undefined,
        params.createdFrom ?? null,
        Boolean(params.readOnly),
      );
    };
    if (params.readOnly)
      return withTelegramReadDeadline({
        timeoutMs: 60_000,
        label: 'Telegram invite links read',
        signal: params.signal,
        create: (signal) => this.context.createClient(params, signal),
        close: (client) => this.context.closeClient(client),
        run,
      });
    const client = await this.context.createClient(params);
    try {
      return await run(client);
    } finally {
      await this.context.closeClient(client);
    }
  }

  async getChannelInviteLink(params: InviteLinkLookup) {
    return this.singleLinkReader.getChannelInviteLink(params);
  }
}
