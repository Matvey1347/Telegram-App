import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type {
  CrossPromotionChannelPlacementInput,
  CrossPromotionPublicationItem,
  TelegramSystemBotPostDraft,
} from '@telegram-system/shared';
import { isISO8601, isUUID } from 'class-validator';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import type { PrismaService } from '../../../prisma/prisma.service';
import { stableCrossPromotionJson } from './cross-promotion-json';
import {
  assertNewDirectPublisherManifest,
  publisherPublications,
} from './cross-promotion-placement-input';
import {
  createCrossPromotionPlan,
  prepareCrossPromotionPlanCreation,
} from './cross-promotion-plan-creation';
import { normalizePlanIds } from './cross-promotion-plan-input';
import type { CreateCrossPromotionPlanDto } from './dto';

const MAX_PLACEMENTS = 100;

function normalizedInstant(value: string) {
  if (
    typeof value !== 'string' ||
    !/(?:Z|[+-]\d{2}:?\d{2})$/.test(value) ||
    !isISO8601(value, { strict: true, strictSeparator: true }) ||
    !Number.isFinite(Date.parse(value))
  ) {
    throw new BadRequestException(
      'Every date needs a valid explicit time zone',
    );
  }
  return new Date(value).toISOString();
}

function normalizedPlacements(
  placements?: CrossPromotionChannelPlacementInput[],
) {
  if (placements == null) return null;
  if (!Array.isArray(placements) || placements.length > MAX_PLACEMENTS) {
    throw new BadRequestException('Invalid cross-promotion placements');
  }
  return placements.map((placement) => {
    if (!placement || typeof placement.telegramChannelId !== 'string') {
      throw new BadRequestException('Every placement needs a channel');
    }
    return {
      ...placement,
      scheduledAt: normalizedInstant(placement.scheduledAt),
      deleteAt:
        placement.deleteAt == null
          ? null
          : normalizedInstant(placement.deleteAt),
    };
  });
}

function normalizedPublications(
  publications?: CrossPromotionPublicationItem[],
) {
  if (publications == null) return null;
  if (!Array.isArray(publications) || publications.length > MAX_PLACEMENTS) {
    throw new BadRequestException('Invalid cross-promotion publications');
  }
  return publications.map((publication) => {
    if (!publication || !Array.isArray(publication.placements)) {
      throw new BadRequestException('Every publication needs placements');
    }
    assertCreativeShape(publication.post);
    return {
      ...publication,
      placements: normalizedPlacements(publication.placements),
    };
  });
}

function assertCreativeShape(post: TelegramSystemBotPostDraft) {
  if (
    !post ||
    (post.title != null && typeof post.title !== 'string') ||
    (post.text != null && typeof post.text !== 'string') ||
    (post.imageUrls != null && !Array.isArray(post.imageUrls)) ||
    (post.mediaItems != null && !Array.isArray(post.mediaItems)) ||
    (post.buttonRows != null &&
      (!Array.isArray(post.buttonRows) ||
        post.buttonRows.some(
          (row) =>
            !Array.isArray(row) ||
            row.some(
              (button) =>
                !button ||
                typeof button.text !== 'string' ||
                typeof button.url !== 'string',
            ),
        )))
  ) {
    throw new BadRequestException('Invalid cross-promotion creative');
  }
}

function prepareDirectCommand(dto: CreateCrossPromotionPlanDto) {
  if (dto.kind !== 'DIRECT_MUTUAL') {
    throw new BadRequestException(
      'Direct scheduling requires a direct promotion',
    );
  }
  const post = dto.publicationPost;
  assertCreativeShape(post);
  if (post.partnerPublicationPost != null)
    assertCreativeShape(post.partnerPublicationPost);
  const publisherPlacements = normalizedPlacements(post.publisherPlacements);
  const groupedPublications = normalizedPublications(
    post.publisherPublications,
  );
  assertNewDirectPublisherManifest(dto);
  const publications = publisherPublications(dto).map((publication) =>
    groupedPublications?.length
      ? publication
      : {
          ...publication,
          post: {
            title: post.title,
            text: post.text,
            plainText: post.plainText,
            formattedHtml: post.formattedHtml,
            imageUrls: post.imageUrls,
            mediaItems: post.mediaItems,
            buttonRows: post.buttonRows,
          },
        },
  );
  const placements = publications.flatMap((publication) =>
    publication.placements.map((placement) => ({
      publicationId: publication.id,
      telegramChannelId: placement.telegramChannelId,
      bookedAt: new Date(normalizedInstant(placement.scheduledAt)),
    })),
  );
  if (!placements.length || placements.length > MAX_PLACEMENTS) {
    throw new BadRequestException(
      'Select between 1 and 100 publisher placements',
    );
  }
  const commandPayload = {
    kind: dto.kind,
    title: dto.title.trim(),
    advertiserId: dto.advertiserId || null,
    partnerTelegramUsername: dto.partnerTelegramUsername?.trim() || null,
    publisherChannelIds: normalizePlanIds(dto.publisherChannelIds),
    partnerChannelIds: normalizePlanIds(dto.partnerChannelIds),
    targets: dto.targets,
    scheduledAt: normalizedInstant(dto.scheduledAt),
    trackingEndsAt:
      dto.trackingEndsAt == null ? null : normalizedInstant(dto.trackingEndsAt),
    publicationPost: {
      ...post,
      publisherPlacements,
      partnerPlacements: normalizedPlacements(post.partnerPlacements),
      publisherPublications: groupedPublications,
      partnerPublications: normalizedPublications(post.partnerPublications),
    },
  };
  const requestFingerprint = createHash('sha256')
    .update(stableCrossPromotionJson(commandPayload))
    .digest('hex');
  return { requestFingerprint, placements, publications };
}

export async function admitDirectScheduling(
  prisma: PrismaService,
  workspaceId: string,
  actorUserId: string,
  clientCommandId: string,
  dto: CreateCrossPromotionPlanDto,
) {
  if (!isUUID(clientCommandId)) {
    throw new BadRequestException(
      'A valid Direct scheduling command ID is required',
    );
  }
  const { requestFingerprint, placements, publications } =
    prepareDirectCommand(dto);
  const scope = {
    workspaceId,
    actorUserId,
    clientCommandId: clientCommandId.toLowerCase(),
  };
  const select = { id: true, planId: true, requestFingerprint: true } as const;
  const replay = async (
    tx: Pick<Prisma.TransactionClient, 'crossPromotionDirectOperation'>,
  ) => {
    const prior = await tx.crossPromotionDirectOperation.findUnique({
      where: { workspaceId_actorUserId_clientCommandId: scope },
      select,
    });
    if (!prior) return null;
    if (prior.requestFingerprint !== requestFingerprint) {
      throw new ConflictException(
        'This Direct scheduling command identifies a different request',
      );
    }
    return { id: prior.id, planId: prior.planId };
  };

  const prior = await replay(prisma);
  if (prior) return prior;
  const prepared = await prepareCrossPromotionPlanCreation(
    prisma,
    workspaceId,
    actorUserId,
    // Keep a single slot identity for stages and the existing draft binder.
    {
      ...dto,
      publicationPost: {
        ...dto.publicationPost,
        publisherPublications: publications,
      },
    },
  );
  const result = await prisma.$transaction(async (tx) => {
    await acquirePostgresTransactionLock(
      tx,
      `direct-promotion-command:${JSON.stringify(scope)}`,
    );
    const accepted = await replay(tx);
    if (accepted) return { accepted, created: false };

    const plan = await createCrossPromotionPlan(tx, prepared);
    const [clock] = await tx.$queryRaw<Array<{ now: Date }>>`
      SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS now
    `;
    if (placements.some((placement) => placement.bookedAt <= clock.now)) {
      throw new BadRequestException(
        'Every new Direct placement must be in the future',
      );
    }
    const operation = await tx.crossPromotionDirectOperation.create({
      data: {
        ...scope,
        planId: plan.id,
        requestFingerprint,
        stages: {
          createMany: {
            data: placements.map((placement, ordinal) => ({
              ...placement,
              ordinal,
              dueAt: clock.now,
            })),
          },
        },
      },
      select: { id: true, planId: true },
    });
    return { accepted: operation, created: true };
  });
  if (result.created)
    notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
  return result.accepted;
}
