import type { TelegramInviteLinksResult } from '@api/telegram/shared/mtproto/telegram-invite-links.types';
import { attributeInviteLinkCreator } from '@api/telegram/shared/invites/telegram-invite-link-attribution';
import type { TelegramInviteAttributionService } from './telegram-invite-attribution.service';

/**
 * Catalog fields for an invite link exactly as Telegram reports it. The daily
 * import upserts them; automatic discovery inserts them for new links only.
 */
export function remoteInviteLinkPayload(params: {
  link: TelegramInviteLinksResult['links'][number];
  maps: Awaited<
    ReturnType<TelegramInviteAttributionService['buildInviteAttributionMaps']>
  >;
  existing: {
    name: string;
    createdBy: string | null;
    adCampaignId: string | null;
    peakAttributedCount: number | null;
    joinedCount: number | null;
    requestedCount: number | null;
  } | null;
  observedAt: Date;
}) {
  const { link, existing, observedAt } = params;
  const attribution = attributeInviteLinkCreator(
    {
      creatorTelegramUserId: link.telegramCreatorUserId,
      creatorUsername: link.creatorUsername,
      creatorFirstName: link.creatorFirstName,
      creatorLastName: link.creatorLastName,
      creatorPhotoUrl: link.creatorPhotoUrl,
    },
    params.maps,
  );
  const joinedCount =
    link.usageObserved === false ? existing?.joinedCount : link.usage;
  const requestedCount =
    link.requestedObserved === false
      ? existing?.requestedCount
      : link.requested;
  const joinedObserved = link.usageObserved !== false;
  const requestedObserved = link.requestedObserved !== false;
  const countersConfirmed = joinedObserved && requestedObserved;
  const currentAttributedCount = (joinedCount ?? 0) + (requestedCount ?? 0);
  return {
    attribution,
    payload: {
      name: link.title || existing?.name || 'Imported MTProto link',
      // A link can be used by a promo, mutual promotion, or campaign and a
      // title/date is not a reliable signal. Campaign ownership is assigned
      // only by the explicit campaign form, never while importing from
      // Telegram.
      adCampaignId: existing?.adCampaignId ?? null,
      telegramInviteLinkId: link.url,
      createdBy:
        existing?.createdBy ||
        [link.creatorFirstName, link.creatorLastName]
          .filter(Boolean)
          .join(' ') ||
        attribution.creatorUsername ||
        null,
      createsJoinRequest: link.requestNeeded,
      expireDate: link.expireDate,
      memberLimit: link.usageLimit,
      joinedCount,
      requestedCount,
      peakAttributedCount: Math.max(
        Number(existing?.peakAttributedCount ?? 0),
        currentAttributedCount,
      ),
      isRevoked: link.revoked,
      lastSyncedAt: countersConfirmed ? observedAt : undefined,
      joinedObserved,
      requestedObserved,
      joinedObservedAt: joinedObserved ? observedAt : undefined,
      requestedObservedAt: requestedObserved ? observedAt : undefined,
      creatorTelegramUserId: link.telegramCreatorUserId,
      creatorUsername: attribution.creatorUsername,
      creatorFirstName: link.creatorFirstName,
      creatorLastName: link.creatorLastName,
      creatorPhotoUrl: link.creatorPhotoUrl,
      creatorMemberId: attribution.creatorMemberId,
      creatorMatchSource: attribution.creatorMatchSource,
      telegramCreatedAt: link.createdAt,
    },
  };
}
