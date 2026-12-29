import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  CrossPromotionChannelPlacementInput,
  CrossPromotionPlacementPost,
} from '@telegram-system/shared';
import { saveRefusal } from './cross-promotion-save-refusal';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { ScheduledPost } from './cross-promotion-placement-input';
import { publisherPlacements } from './cross-promotion-plan-input';
import {
  placementSlot,
  recordBindings,
} from './cross-promotion-placement-binding';
import type { CreateCrossPromotionPlanDto } from './dto';

const LEGACY_PUBLICATION_ID = 'legacy-publisher-publication';

type Slot = {
  publicationId: string;
  placement: CrossPromotionChannelPlacementInput;
};

type StoredPlan = {
  status?: string;
  publicationPost?: unknown;
  placementPostIds?: unknown;
  publisherChannelIds?: string[];
  scheduledAt: Date;
};

const json = <T>(value: unknown, fallback: T): T =>
  value && typeof value === 'object' ? (value as T) : fallback;

/** The oldest plans keep only channel ids and one plan time. */
function publisherSlots(
  post: CrossPromotionPlacementPost,
  publisherChannelIds: string[],
  scheduledAt: string,
): Slot[] {
  if (post.publisherPublications?.length)
    return post.publisherPublications.flatMap((publication) =>
      publication.placements.map((placement) => ({
        publicationId: publication.id,
        placement,
      })),
    );
  return publisherPlacements(post, publisherChannelIds, scheduledAt).map(
    (placement) => ({ publicationId: LEGACY_PUBLICATION_ID, placement }),
  );
}

const slotKey = (publicationId: string, channelId: string) =>
  `${publicationId}:${channelId}`;

const instant = (value: string | null | undefined) =>
  value ? Date.parse(value) : null;
/**
 * The editor shows minutes: it sends a stored time with its seconds cut off.
 * Only that exact value means "unchanged"; any other value, seconds included,
 * is a change the caller asked for.
 */
export const editorKept = (
  stored: string | null | undefined,
  sent: string | null | undefined,
) =>
  instant(sent) === instant(stored) ||
  (stored != null &&
    instant(sent) === Math.floor(Date.parse(stored) / 60_000) * 60_000);

type PostFields = Partial<
  Pick<
    CrossPromotionPlacementPost,
    'title' | 'text' | 'imageUrls' | 'mediaItems' | 'buttonRows'
  >
>;

/** What Telegram shows of a post: title, text, media and buttons. */
export const contentSignature = (post: PostFields | undefined) =>
  JSON.stringify([
    post?.title?.trim() ?? '',
    post?.text ?? '',
    post?.imageUrls ?? [],
    post?.mediaItems ?? [],
    post?.buttonRows ?? [],
  ]);

const refuse = (reason: string) => new BadRequestException(reason);

/**
 * The stored Telegram posts a slot may own. A link names its slot by
 * publication id. A link that names no stored slot (written before ids
 * existed, or renamed away when history plans were combined) may belong to
 * any slot of its channel, so it counts for each of them. 'ambiguous': two
 * links name the slot itself.
 */
function slotLinks(
  links: ScheduledPost[],
  slot: Slot,
  stored: Map<string, Slot>,
): ScheduledPost[] | 'ambiguous' {
  const own = slotKey(slot.publicationId, slot.placement.telegramChannelId);
  const named = (link: ScheduledPost) =>
    slotKey(
      link.publicationId ?? LEGACY_PUBLICATION_ID,
      link.telegramChannelId,
    );
  const sameChannel = links.filter(
    (link) => link.telegramChannelId === slot.placement.telegramChannelId,
  );
  if (sameChannel.filter((link) => named(link) === own).length > 1)
    return 'ambiguous';
  return sameChannel.filter(
    (link) => named(link) === own || !stored.has(named(link)),
  );
}

/** Keys must identify one slot each, or a change could hide behind another. */
function uniqueSlots(slots: Slot[], publicationId?: string) {
  const byKey = new Map<string, Slot>();
  for (const slot of slots) {
    const key = slotKey(
      publicationId ?? slot.publicationId,
      slot.placement.telegramChannelId,
    );
    if (byKey.has(key))
      throw refuse('Each publication may use a channel only once.');
    byKey.set(key, slot);
  }
  return byKey;
}

/** Both empty arrays and no linked posts distinguish an empty plan from merged legacy history. */
export const hasNoStoredPublisherPosts = (
  post: CrossPromotionPlacementPost,
  links: unknown,
) =>
  Array.isArray(post.publisherPublications) &&
  !post.publisherPublications.length &&
  Array.isArray(post.publisherPlacements) &&
  !post.publisherPlacements.length &&
  Array.isArray(links) &&
  !links.length;

/** A legacy plan stores one implicit publication; the editor sends it with its own id. */
const isLegacySave = (
  storedPost: CrossPromotionPlacementPost,
  dto: CreateCrossPromotionPlanDto,
  storedLinks: unknown,
) =>
  !storedPost.publisherPublications?.length &&
  !hasNoStoredPublisherPosts(storedPost, storedLinks) &&
  dto.publicationPost.publisherPublications?.length === 1;

/**
 * Publications a save adds whose time is still ahead: Telegram must be told
 * about each of them (see `checkHistoricalSave`, which refuses them unless a
 * post was scheduled for the slot first).
 */
export function addedUnsentSlots(
  existing: StoredPlan,
  dto: CreateCrossPromotionPlanDto,
  now = Date.now(),
): Slot[] {
  const storedPost = json<CrossPromotionPlacementPost>(
    existing.publicationPost,
    {} as CrossPromotionPlacementPost,
  );
  if (isLegacySave(storedPost, dto, existing.placementPostIds)) return [];
  const stored = uniqueSlots(
    publisherSlots(
      storedPost,
      existing.publisherChannelIds ?? [],
      existing.scheduledAt.toISOString(),
    ),
  );
  const next = uniqueSlots(
    publisherSlots(
      dto.publicationPost,
      dto.publisherChannelIds,
      dto.scheduledAt,
    ),
  );
  return [...next]
    .filter(
      ([key, { placement }]) =>
        !stored.has(key) && Date.parse(placement.scheduledAt) > now,
    )
    .map(([, slot]) => slot);
}

/**
 * A metadata-only save writes the plan, never Telegram. It must not move,
 * remove or replace a publication whose post has not been sent, nor promise a
 * new future publication: Telegram would keep publishing the old schedule
 * while the plan shows another one. Returns the save with untouched slots at
 * their exact stored times. `addedLinks` are posts the caller already
 * scheduled in Telegram for added slots: only those slots may be added.
 */
export async function checkHistoricalSave(
  prisma: PrismaService,
  workspaceId: string,
  existing: StoredPlan,
  dto: CreateCrossPromotionPlanDto,
  now = Date.now(),
  addedLinks: ScheduledPost[] = [],
  /** Slots whose time or content Telegram already took (`name` = publication:channel). */
  applied: ReadonlySet<string> = new Set(),
): Promise<CreateCrossPromotionPlanDto> {
  // Never release or overwrite a claim held by a running Telegram change.
  if (existing.status === 'RESCHEDULING')
    throw saveRefusal('CROSS_PROMOTION_PLAN_HELD');
  const storedPost = json<CrossPromotionPlacementPost>(
    existing.publicationPost,
    {} as CrossPromotionPlacementPost,
  );
  const stored = uniqueSlots(
    publisherSlots(
      storedPost,
      existing.publisherChannelIds ?? [],
      existing.scheduledAt.toISOString(),
    ),
  );
  // A legacy plan stores one implicit publication; the editor sends it with
  // its own id.
  const legacy = isLegacySave(storedPost, dto, existing.placementPostIds);
  // Every check below sees the instants that will be written: untouched
  // slots keep their exact stored times, seconds included.
  const publicationPost = keepStoredTimes(dto, stored, legacy);
  const next = uniqueSlots(
    publisherSlots(publicationPost, dto.publisherChannelIds, dto.scheduledAt),
    legacy ? LEGACY_PUBLICATION_ID : undefined,
  );
  for (const [key, { placement }] of next) {
    // An unparsable time would silently drop a publication or its deadline.
    if (
      Number.isNaN(Date.parse(placement.scheduledAt)) ||
      (placement.deleteAt && Number.isNaN(Date.parse(placement.deleteAt)))
    )
      throw refuse('Publication times must be valid dates.');
    const before = stored.get(key)?.placement;
    const changed =
      !before ||
      instant(before.scheduledAt) !== instant(placement.scheduledAt) ||
      instant(before.deleteAt) !== instant(placement.deleteAt);
    if (
      changed &&
      placement.deleteAt &&
      Date.parse(placement.deleteAt) <= Date.parse(placement.scheduledAt)
    )
      throw refuse('A publication must be deleted after it is published.');
  }
  const scheduledKeys = new Set(
    addedLinks.map((link) =>
      slotKey(
        link.publicationId ?? LEGACY_PUBLICATION_ID,
        link.telegramChannelId,
      ),
    ),
  );
  const added = [...next].some(
    ([key, { placement }]) =>
      !stored.has(key) &&
      !scheduledKeys.has(key) &&
      Date.parse(placement.scheduledAt) > now,
  );
  const links = json<ScheduledPost[]>(existing.placementPostIds, []);
  // An unbound post may belong to any slot of its channel. Check before
  // accepting newly scheduled slots, even when the editor adds several at once.
  const addedChannels = new Set(
    [...next]
      .filter(
        ([key, { placement }]) =>
          !stored.has(key) && Date.parse(placement.scheduledAt) > now,
      )
      .map(([, { placement }]) => placement.telegramChannelId),
  );
  const storedSlots = [...stored.values()].map((slot) => ({
    telegramChannelId: slot.placement.telegramChannelId,
    publicationId:
      slot.publicationId === LEGACY_PUBLICATION_ID
        ? undefined
        : slot.publicationId,
  }));
  const unboundIds = links
    .filter(
      (link) =>
        addedChannels.has(link.telegramChannelId) &&
        !placementSlot(storedSlots, link, links),
    )
    .map((link) => link.managedPostId);
  if (
    unboundIds.length &&
    (await prisma.telegramManagedPost.findFirst({
      where: {
        workspaceId,
        id: { in: unboundIds },
        status: { not: 'PUBLISHED' },
      },
      select: { id: true },
    }))
  )
    throw saveRefusal('CROSS_PROMOTION_UNSENT_SLOT_CHANGE');
  const textFor = (post: CrossPromotionPlacementPost, id: string) =>
    contentSignature(
      id === LEGACY_PUBLICATION_ID
        ? post
        : post.publisherPublications?.find((item) => item.id === id)?.post,
    );
  for (const [key, slot] of stored) {
    const after = next.get(key);
    const nextId = legacy
      ? dto.publicationPost.publisherPublications![0].id
      : slot.publicationId;
    if (
      after &&
      Date.parse(slot.placement.scheduledAt) > now &&
      textFor(storedPost, slot.publicationId) !==
        textFor(publicationPost, nextId) &&
      slotLinks(links, slot, stored).length === 0
    )
      throw saveRefusal('CROSS_PROMOTION_UNSENT_SLOT_CHANGE');
  }
  const touched = [...stored]
    .filter(([key, slot]) => {
      if (applied.has(key)) return false;
      const after = next.get(key)?.placement;
      const nextId = legacy
        ? dto.publicationPost.publisherPublications![0].id
        : slot.publicationId;
      return (
        !after ||
        textFor(storedPost, slot.publicationId) !==
          textFor(publicationPost, nextId) ||
        instant(after.scheduledAt) !== instant(slot.placement.scheduledAt) ||
        // An earlier deadline could delete a post before it goes out.
        (instant(after.deleteAt) !== instant(slot.placement.deleteAt) &&
          Boolean(after.deleteAt) &&
          Date.parse(after.deleteAt!) <= now)
      );
    })
    .map(([, slot]) => slotLinks(links, slot, stored));
  const postIds = touched.flatMap((owned) =>
    owned === 'ambiguous' ? [] : owned.map((link) => link.managedPostId),
  );
  const unsent = postIds.length
    ? await prisma.telegramManagedPost.findMany({
        where: {
          workspaceId,
          id: { in: postIds },
          status: { not: 'PUBLISHED' },
        },
        select: { id: true },
      })
    : [];
  if (added || unsent.length || touched.includes('ambiguous'))
    throw saveRefusal('CROSS_PROMOTION_UNSENT_SLOT_CHANGE');
  // Each stored post keeps the slot it was bound to before this save, by
  // name; a post whose binding was not proven, or whose slot is removed,
  // stays unbound for good. A save never creates a new guess.
  const publicationId = (slot: Slot) =>
    legacy
      ? dto.publicationPost.publisherPublications![0].id
      : slot.publicationId;
  const placementPostIds = dto.publicationPost.publisherPublications?.length
    ? recordBindings(
        [...stored.values()].map((slot) => ({
          ...slot,
          telegramChannelId: slot.placement.telegramChannelId,
          publicationId:
            slot.publicationId === LEGACY_PUBLICATION_ID
              ? undefined
              : slot.publicationId,
        })),
        links,
        (slot) => {
          const key = slotKey(
            slot.publicationId ?? LEGACY_PUBLICATION_ID,
            slot.telegramChannelId,
          );
          return next.has(key) ? publicationId(stored.get(key)!) : undefined;
        },
      )
    : links;
  const checked = {
    ...dto,
    publicationPost,
    placementPostIds: [...placementPostIds, ...addedLinks],
  };
  return checked;
}

/** Untouched slots keep their exact stored instants instead of the editor's. */
function keepStoredTimes(
  dto: CreateCrossPromotionPlanDto,
  stored: Map<string, Slot>,
  legacy: boolean,
): CrossPromotionPlacementPost {
  const keep = (
    publicationId: string,
    placement: CrossPromotionChannelPlacementInput,
  ) => {
    const before = stored.get(
      slotKey(publicationId, placement.telegramChannelId),
    )?.placement;
    if (!before || !editorKept(before.scheduledAt, placement.scheduledAt))
      return placement;
    return {
      ...placement,
      scheduledAt: before.scheduledAt,
      deleteAt: editorKept(before.deleteAt, placement.deleteAt)
        ? before.deleteAt
        : placement.deleteAt,
    };
  };
  const post = dto.publicationPost;
  if (post.publisherPublications?.length)
    return {
      ...post,
      publisherPublications: post.publisherPublications.map((publication) => ({
        ...publication,
        placements: publication.placements.map((placement) =>
          keep(legacy ? LEGACY_PUBLICATION_ID : publication.id, placement),
        ),
      })),
    };
  if (!post.publisherPlacements?.length) return post;
  return {
    ...post,
    publisherPlacements: post.publisherPlacements.map((placement) =>
      keep(LEGACY_PUBLICATION_ID, placement),
    ),
  };
}

/** The stored links of a checked save, each with its recorded binding. */
export const recordedLinks = (dto: CreateCrossPromotionPlanDto) =>
  (dto as { placementPostIds?: ScheduledPost[] }).placementPostIds;

/** A conditional plan write found the row changed since it was checked. */
export function rethrowStaleWrite(error: unknown): never {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2025'
  )
    throw saveRefusal('CROSS_PROMOTION_PLAN_CHANGED');
  throw error;
}
