import { BadRequestException } from '@nestjs/common';
import { Api, TelegramClient } from 'telegram';
import {
  canonicalTelegramInviteLink,
  normalizeTelegramUsername,
  parseTelegramImportInput,
} from '@api/telegram/shared/imports/telegram-import.helpers';
import { readInviteImporterCount } from './telegram-pending-join-requests';
import { withTelegramReadDeadline } from './telegram-publication-deadline';
import { assertExpectedTelegramSender } from './telegram-mtproto-expected-identity';
import { getTelegramFloodWaitSeconds } from './telegram-session-errors';
import type { TelegramInviteLinksResult } from './telegram-invite-links.types';
import type {
  StoredTelegramChannelReference,
  ExportedInvitePayload,
} from './telegram-mtproto-client-types';
import type { InviteLinksDependencies } from './telegram-mtproto-invite-links';

export type InviteLinkLookup = {
  apiId: string;
  apiHash: string;
  session: string;
  channel: StoredTelegramChannelReference;
  inviteLink: string;
  joinedFrom?: Date | null;
  joinedUntil?: Date | null;
  includePendingSince?: boolean;
  preferLivePending?: boolean;
  readOnly?: boolean;
  expectedTelegramUserId?: string;
  signal?: AbortSignal;
  knownInvite?: Omit<
    TelegramInviteLinksResult['links'][number],
    'usage' | 'requested'
  >;
};

export class TelegramMtprotoInviteLinkReader {
  constructor(
    private readonly context: InviteLinksDependencies,
    private readonly unwrapExportedChatInvite: (
      invite: unknown,
    ) => ExportedInvitePayload | null,
  ) {}
  async getChannelInviteLink(
    params: InviteLinkLookup,
  ): Promise<TelegramInviteLinksResult['links'][number]> {
    const parsed = parseTelegramImportInput(params.inviteLink);
    if (parsed.type !== 'invite') {
      throw new BadRequestException(
        'Enter a valid private Telegram invite link.',
      );
    }
    if (
      params.readOnly &&
      (!params.channel.telegramChatId || !params.expectedTelegramUserId)
    )
      throw new BadRequestException(
        'Read-only invite lookup requires an exact Telegram sender and channel',
      );
    const run = async (client: TelegramClient) => {
      if (params.expectedTelegramUserId)
        await assertExpectedTelegramSender(
          client,
          params.expectedTelegramUserId,
        );
      const resolve = (channel: StoredTelegramChannelReference) =>
        params.readOnly
          ? this.context.resolveStoredChannel(
              client,
              channel,
              true,
              true,
              false,
            )
          : this.context.resolveStoredChannel(client, channel);
      let resolved = await resolve(params.channel);
      const fetchInvite = () =>
        this.context.withTimeout(
          client.invoke(
            new Api.messages.GetExportedChatInvite({
              peer: resolved.peer,
              link: parsed.inviteLink,
            }),
          ),
          this.context.telegramResolveTimeoutMs,
          'Telegram invite-link lookup',
        );
      let response: unknown;
      try {
        try {
          response = await fetchInvite();
        } catch (error) {
          const code = (error as { errorMessage?: string })?.errorMessage;
          if (
            code !== 'CHANNEL_INVALID' ||
            resolved.channel?.resolvedBy !== 'stored-peer'
          )
            throw error;
          resolved = await resolve({
            ...params.channel,
            telegramAccessHash: null,
          });
          response = await fetchInvite();
        }
      } catch (error) {
        if (params.readOnly && getTelegramFloodWaitSeconds(error) !== null)
          throw error;
        // After an owner change Telegram can hide another admin's export entry.
        // The exact-link importer queries can still return verified counters.
        const known = params.knownInvite;
        if (
          known &&
          !known.revoked &&
          (!known.expireDate || known.expireDate > new Date())
        ) {
          const peer = resolved.peer;
          const run = <T>(request: Promise<T>) =>
            this.context.withTimeout(
              request,
              this.context.telegramResolveTimeoutMs,
              'Telegram invite-link importer lookup',
            );
          const read = (requested: boolean) =>
            readInviteImporterCount(
              client,
              peer,
              requested,
              run,
              parsed.inviteLink,
              undefined,
              Boolean(params.readOnly),
            );
          const period = (requested: boolean) =>
            params.joinedFrom
              ? this.countInviteLinkJoinsInPeriod({
                  client,
                  peer,
                  inviteLink: parsed.inviteLink,
                  from: params.joinedFrom,
                  until: params.joinedUntil ?? new Date(),
                  requested,
                })
              : null;
          const [usage, requested, joinedWithinPeriod, pendingWithinPeriod] =
            await Promise.all([
              read(false),
              known.requestNeeded ? read(true) : null,
              period(false),
              params.includePendingSince ? period(true) : null,
            ]);
          if (
            usage != null ||
            requested != null ||
            joinedWithinPeriod != null ||
            pendingWithinPeriod != null
          ) {
            return {
              ...known,
              usage: usage ?? 0,
              requested: requested ?? 0,
              usageObserved: usage != null,
              requestedObserved: requested != null || !known.requestNeeded,
              joinedWithinPeriod,
              pendingWithinPeriod,
            };
          }
        }
        this.context.mapInviteError(error);
      }

      const invite = this.unwrapExportedChatInvite(response);
      const url = String(invite?.link || '').trim();
      const creatorTelegramUserId = this.context
        .toBigInt(invite?.adminId)
        ?.toString();
      if (!invite || !url || !creatorTelegramUserId) {
        throw new BadRequestException(
          'Telegram did not return this invite link for the selected channel.',
        );
      }
      const users = Array.isArray((response as { users?: unknown[] })?.users)
        ? (response as { users: unknown[] }).users
        : [];
      let creator = users.find(
        (user): user is Api.User =>
          user instanceof Api.User && String(user.id) === creatorTelegramUserId,
      );
      if (!creator) {
        const directory = await this.context.loadChannelInviteAdminsDirectory(
          client,
          this.context.asImportableTelegramEntity(resolved.entity, 'channel'),
          [],
          ...(params.readOnly ? ([true] as const) : []),
        );
        creator = directory.get(creatorTelegramUserId) ?? creator;
      }
      creator = creator
        ? await this.context.getInviteCreatorWithDetails(
            client,
            creator,
            Boolean(params.readOnly),
          )
        : undefined;
      const joinedWithinPeriod = params.joinedFrom
        ? await this.countInviteLinkJoinsInPeriod({
            client,
            peer: resolved.peer,
            inviteLink: parsed.inviteLink,
            from: params.joinedFrom,
            until: params.joinedUntil ?? new Date(),
            respectFloodWait: params.readOnly,
          })
        : null;

      const pendingWithinPeriod =
        params.joinedFrom && params.includePendingSince
          ? await this.countInviteLinkJoinsInPeriod({
              client,
              peer: resolved.peer,
              inviteLink: parsed.inviteLink,
              from: params.joinedFrom,
              until: params.joinedUntil ?? new Date(),
              requested: true,
              respectFloodWait: params.readOnly,
            })
          : undefined;

      const runCount = <T>(request: Promise<T>) =>
        this.context.withTimeout(
          request,
          this.context.telegramResolveTimeoutMs,
          'Telegram invite-link counter lookup',
        );
      const usage =
        this.context.toFiniteNumber(invite.usage) ??
        (await readInviteImporterCount(
          client,
          resolved.peer,
          false,
          runCount,
          url,
          undefined,
          Boolean(params.readOnly),
        ));
      const exportedPending = this.context.toFiniteNumber(invite.requested);
      const liveRequested =
        invite.requestNeeded &&
        (params.preferLivePending || exportedPending == null)
          ? await readInviteImporterCount(
              client,
              resolved.peer,
              true,
              runCount,
              url,
              undefined,
              Boolean(params.readOnly),
            )
          : null;
      const requested =
        invite.requestNeeded && params.preferLivePending
          ? liveRequested
          : (liveRequested ??
            exportedPending ??
            (invite.requestNeeded ? null : 0));

      return {
        url: canonicalTelegramInviteLink(parsed.inviteHash),
        title:
          typeof invite.title === 'string' && invite.title.trim()
            ? invite.title
            : null,
        telegramCreatorUserId: creatorTelegramUserId,
        creatorUsername: creator
          ? normalizeTelegramUsername(creator.username)
          : null,
        creatorFirstName: creator?.firstName || null,
        creatorLastName: creator?.lastName || null,
        creatorPhotoUrl: creator
          ? await this.context.getInviteAdminPhotoUrl(
              client,
              creator,
              Boolean(params.readOnly),
            )
          : null,
        createdAt: this.context.toTelegramDate(invite.date),
        startDate: this.context.toTelegramDate(invite.startDate),
        expireDate: this.context.toTelegramDate(invite.expireDate),
        usageLimit: this.context.toFiniteNumber(invite.usageLimit),
        usage: usage ?? 0,
        requested: requested ?? 0,
        usageObserved: usage != null,
        requestedObserved: requested != null,
        requestNeeded: Boolean(invite.requestNeeded),
        permanent: Boolean(invite.permanent),
        revoked: Boolean(invite.revoked),
        joinedWithinPeriod,
        ...(params.includePendingSince
          ? { pendingWithinPeriod: pendingWithinPeriod ?? null }
          : {}),
      };
    };
    if (params.readOnly)
      return withTelegramReadDeadline({
        timeoutMs: 60_000,
        label: 'Telegram invite link read',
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

  private async countInviteLinkJoinsInPeriod(params: {
    client: TelegramClient;
    peer: Api.TypeInputPeer;
    inviteLink: string;
    from: Date;
    until: Date;
    requested?: boolean;
    respectFloodWait?: boolean;
  }): Promise<number | null> {
    const limit = 100;
    let offsetDate = 0;
    let offsetUser: Api.TypeInputUser = new Api.InputUserEmpty();
    let count = 0;
    const seen = new Set<string>();
    let previousCursor = '';

    try {
      for (let page = 0; page < this.context.maxInviteLinkPages; page += 1) {
        const response = (await this.context.withTimeout(
          params.client.invoke(
            new Api.messages.GetChatInviteImporters({
              peer: params.peer,
              link: params.inviteLink,
              requested: params.requested === true,
              offsetDate,
              offsetUser,
              limit,
            }),
          ),
          this.context.telegramResolveTimeoutMs,
          'Telegram invite-link importers lookup',
        )) as {
          count?: number;
          importers?: Array<{ date?: unknown; userId?: unknown }>;
          users?: unknown[];
        };
        const { importers, count: total } = response;
        if (
          !Array.isArray(importers) ||
          typeof total !== 'number' ||
          !Number.isSafeInteger(total) ||
          total < 0
        )
          return null;
        let previousDate = offsetDate || Number.POSITIVE_INFINITY;
        let reachedBeforePeriod = false;
        for (const importer of importers) {
          const joinedAt = this.context.toTelegramDate(importer.date);
          const userId = this.context.toBigInt(importer.userId)?.toString();
          if (
            !joinedAt ||
            !userId ||
            seen.has(userId) ||
            joinedAt.getTime() / 1000 > previousDate
          )
            return null;
          seen.add(userId);
          previousDate = joinedAt.getTime() / 1000;
          if (joinedAt < params.from) reachedBeforePeriod = true;
          else if (joinedAt < params.until) count += 1;
        }
        if (seen.size > total) return null;
        if (reachedBeforePeriod || seen.size === total) return count;
        if (!importers.length) return null;

        const last = importers[importers.length - 1];
        const lastUserId = this.context.toBigInt(last.userId)?.toString();
        const lastUser = (response.users ?? []).find(
          (user): user is Api.User =>
            user instanceof Api.User && String(user.id) === lastUserId,
        );
        const nextOffsetDate = this.context.toFiniteNumber(last.date) ?? 0;
        const nextCursor = `${nextOffsetDate}:${lastUserId ?? ''}`;
        if (!lastUser || nextCursor === previousCursor) return null;
        offsetDate = nextOffsetDate;
        offsetUser = await this.context.resolveInviteAdminInputUser({
          client: params.client,
          user: lastUser,
          selfUserId: null,
          respectFloodWait: params.respectFloodWait,
        });
        previousCursor = nextCursor;
      }
      return null;
    } catch (error) {
      if (
        params.respectFloodWait &&
        getTelegramFloodWaitSeconds(error) !== null
      )
        throw error;
      return null;
    }
  }
}
