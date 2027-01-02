import {
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createPaginatedResponse,
  normalizePagination,
} from '../../../common/pagination/pagination.utils';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { iconToResolvedEmoji } from '../../../common/icons/resolved-emoji';
import { withWorkspaceMemberAvatar } from '../../../common/workspace-member-presentation';
import {
  CreatePromoDto,
  CreatePromoLeadTypeDto,
  PromoBatchSettingsDto,
  PromoQueryDto,
  UpdatePromoDto,
} from './dto';
import { Prisma, PromoStatus } from '@prisma/client';
import { assertImageUpload } from '../../../common/security/image-signature';
import { advertiserPhotoUrl } from '../../telegram/telegram-crm/telegram-advertiser-photo.service';
import { adsChannelWhere } from '../ads-channel-scope';
import {
  leadsFields,
  leadsWhere,
  listLeadTypes,
  lockLeadTypes,
  resolveLeadTypeFilter,
} from './promo-leads';
import {
  createLeadType,
  listLeadCatalog,
  updateLeadType,
  renameLeadType,
} from './promo-lead-catalog';
import { promoPostPlan } from './promo-post-plan';
import { isProductionBotInviteCreator } from '@api/telegram/shared/invites/telegram-system-bot-creator';

const PROMO_PREVIEW_TEXT_MAX_LENGTH = 360;

/** A promo without a channel (client promo) is always visible; otherwise its channel must be live. */
function promoChannelVisibleWhere(workspaceId: string) {
  return {
    OR: [
      { telegramChannelId: null },
      { telegramChannel: { workspaceId, archivedAt: null } },
    ],
  } satisfies Prisma.PromoWhereInput;
}

/** The client of a client promo with the photo its card shows instead of a channel. */
const promoAdvertiserSelect = {
  select: {
    id: true,
    displayName: true,
    telegramPhotoUrl: true,
    crmPeers: {
      where: { photoUrl: { not: null } },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      select: { photoUrl: true },
      take: 10,
    },
  },
} satisfies Prisma.Promo$advertiserArgs;

type PromoAdvertiserRow = {
  id: string;
  displayName: string;
  telegramPhotoUrl: string | null;
  crmPeers: Array<{ photoUrl: string | null }>;
} | null;

function presentPromo<
  T extends {
    icon: Parameters<typeof iconToResolvedEmoji>[0];
    assignedMember: Parameters<typeof withWorkspaceMemberAvatar>[0];
    advertiser: PromoAdvertiserRow;
  },
>(row: T) {
  const { advertiser } = row;
  const invite = (
    row as T & {
      defaultInviteLink?: { creatorTelegramUserId?: string | null } | null;
    }
  ).defaultInviteLink;
  return {
    ...row,
    ...(invite && 'creatorTelegramUserId' in invite
      ? {
          defaultInviteLink: {
            ...invite,
            creatorIsSystemBot: isProductionBotInviteCreator(
              invite.creatorTelegramUserId,
            ),
          },
        }
      : {}),
    iconPresentation: iconToResolvedEmoji(row.icon),
    assignedMember: withWorkspaceMemberAvatar(row.assignedMember),
    advertiser: advertiser
      ? {
          id: advertiser.id,
          displayName: advertiser.displayName,
          photoUrl: advertiserPhotoUrl(advertiser),
        }
      : null,
  };
}

const promoDetailSelect = {
  id: true,
  workspaceId: true,
  telegramChannelId: true,
  iconId: true,
  title: true,
  text: true,
  previewText: true,
  previewImageUrl: true,
  plainText: true,
  formattedHtml: true,
  angle: true,
  imageData: true,
  imageUrls: true,
  mediaItems: true,
  buttonRows: true,
  defaultInviteLinkId: true,
  status: true,
  archivedAt: true,
  isClient: true,
  isLeads: true,
  leadTypes: true,
  postPlan: true,
  assignedMemberId: true,
  createdByUserId: true,
  advertiserId: true,
  advertiser: promoAdvertiserSelect,
  createdAt: true,
  updatedAt: true,
  telegramChannel: {
    select: { id: true, title: true, username: true, photoUrl: true },
  },
  defaultInviteLink: {
    select: {
      id: true,
      telegramChannelId: true,
      adCampaignId: true,
      name: true,
      url: true,
      joinedCount: true,
      requestedCount: true,
      isRevoked: true,
      expireDate: true,
      memberLimit: true,
      createsJoinRequest: true,
      creatorTelegramUserId: true,
      creatorUsername: true,
      creatorFirstName: true,
      creatorLastName: true,
      creatorPhotoUrl: true,
      creatorMatchSource: true,
      creatorMember: WorkspaceService.assignedMemberInclude,
    },
  },
  icon: true,
  assignedMember: WorkspaceService.assignedMemberInclude,
  createdByUser: WorkspaceService.createdByUserInclude,
} satisfies Prisma.PromoSelect;

export function promoPreviewText(input: {
  plainText?: string | null;
  text?: string | null;
}) {
  const value = input.plainText?.trim() || input.text?.trim();
  return value ? value.slice(0, PROMO_PREVIEW_TEXT_MAX_LENGTH) : null;
}

export function promoPreviewImageUrl(input: {
  imageData?: string | null;
  imageUrls?: string[] | null;
  mediaItems?: unknown;
}) {
  const mediaPhoto = Array.isArray(input.mediaItems)
    ? input.mediaItems.find((item): item is { kind: 'PHOTO'; url: string } =>
        Boolean(
          item &&
          typeof item === 'object' &&
          (item as { kind?: unknown }).kind === 'PHOTO' &&
          typeof (item as { url?: unknown }).url === 'string',
        ),
      )?.url
    : undefined;
  const value = [mediaPhoto, ...(input.imageUrls ?? []), input.imageData]
    .find(
      (candidate) =>
        typeof candidate === 'string' &&
        Boolean(candidate.trim()) &&
        !candidate.trim().startsWith('data:'),
    )
    ?.trim();
  return value || null;
}

export const PROMO_IMAGE_MAX_BYTES = 10 * 1024 * 1024;

@Injectable()
export class PromosService {
  constructor(
    private prisma: PrismaService,
    private workspaceService: WorkspaceService,
    private configService: ConfigService,
  ) {}
  private async workspace(userId: string) {
    return this.workspaceService.resolveWorkspaceIdForUser(userId);
  }
  private async validateChannel(
    workspaceId: string,
    telegramChannelId: string,
  ) {
    const channel = await this.prisma.telegramChannel.findFirst({
      where: { id: telegramChannelId, workspaceId, archivedAt: null },
      select: { id: true },
    });
    if (!channel) throw new NotFoundException('Telegram channel not found');
  }
  private async validateAdvertiser(workspaceId: string, advertiserId: string) {
    const advertiser = await this.prisma.telegramAdvertiser.findFirst({
      where: { id: advertiserId, workspaceId },
      select: { id: true },
    });
    if (!advertiser) throw new NotFoundException('Client not found');
  }
  async findAll(userId: string, query: PromoQueryDto = {}) {
    const workspaceId = await this.workspace(userId);
    const leadType = query.leadType
      ? await resolveLeadTypeFilter(this.prisma, workspaceId, query.leadType)
      : undefined;
    const search = query.search?.trim();
    const matchingStatuses = search
      ? Object.values(PromoStatus).filter((status) =>
          status.toLowerCase().includes(search.toLowerCase()),
        )
      : [];
    // Channel-less (client) promos belong to no channel, so a channel scope never hides them.
    const channelScope = adsChannelWhere(
      query.telegramChannelId,
      query.telegramChannelIds,
    );
    const { AND: leadsAnd = [], ...category } = leadsWhere(query);
    const where: Prisma.PromoWhereInput = {
      workspaceId,
      ...category,
      AND: [
        ...[leadsAnd].flat(),
        promoChannelVisibleWhere(workspaceId),
        ...(channelScope
          ? [
              {
                OR: [
                  { telegramChannelId: channelScope },
                  { telegramChannelId: null },
                ],
              },
            ]
          : []),
      ],
      assignedMemberId: query.assignedMemberId || undefined,
      advertiserId: query.advertiserId || undefined,
      leadTypes: leadType ? { has: leadType } : undefined,
      archivedAt: query.archived === 'true' ? { not: null } : null,
      ...(query.isClient !== undefined
        ? { isClient: query.isClient === 'true' }
        : {}),
      ...(search
        ? {
            OR: [
              { title: { contains: search, mode: 'insensitive' } },
              { text: { contains: search, mode: 'insensitive' } },
              ...(matchingStatuses.length
                ? [{ status: { in: matchingStatuses } }]
                : []),
              {
                advertiser: {
                  displayName: { contains: search, mode: 'insensitive' },
                },
              },
              {
                telegramChannel: {
                  workspaceId,
                  OR: [
                    { title: { contains: search, mode: 'insensitive' } },
                    { username: { contains: search, mode: 'insensitive' } },
                  ],
                },
              },
            ],
          }
        : {}),
    };
    const pagination = normalizePagination(query);
    const [items, totalItems] = await this.prisma.$transaction([
      this.prisma.promo.findMany({
        where,
        select: {
          id: true,
          workspaceId: true,
          telegramChannelId: true,
          iconId: true,
          title: true,
          text: true,
          previewText: true,
          previewImageUrl: true,
          plainText: true,
          formattedHtml: true,
          imageUrls: true,
          mediaItems: true,
          buttonRows: true,
          status: true,
          archivedAt: true,
          isClient: true,
          isLeads: true,
          leadTypes: true,
          postPlan: true,
          assignedMemberId: true,
          advertiserId: true,
          advertiser: promoAdvertiserSelect,
          createdAt: true,
          updatedAt: true,
          telegramChannel: {
            select: { id: true, title: true, username: true, photoUrl: true },
          },
          defaultInviteLink: { select: { url: true } },
          createdByUser: { select: { id: true, name: true } },
          icon: true,
          assignedMember: WorkspaceService.assignedMemberInclude,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: pagination.skip,
        take: pagination.take,
      }),
      this.prisma.promo.count({ where }),
    ]);
    return createPaginatedResponse(
      items.map(presentPromo),
      totalItems,
      pagination,
    );
  }
  async leadTypes(userId: string) {
    return listLeadTypes(this.prisma, await this.workspace(userId));
  }
  async leadTypeCatalog(userId: string) {
    return listLeadCatalog(this.prisma, await this.workspace(userId));
  }
  async createLeadType(userId: string, dto: CreatePromoLeadTypeDto) {
    const workspaceId = await this.workspace(userId);
    const iconId = await this.resolveIconId(workspaceId, dto.iconId);
    return this.prisma.$transaction(async (tx) => {
      await lockLeadTypes(tx, workspaceId);
      return createLeadType(tx, workspaceId, {
        name: dto.name,
        iconId,
        color: dto.color,
      });
    });
  }
  async updateLeadType(userId: string, dto: CreatePromoLeadTypeDto) {
    const workspaceId = await this.workspace(userId);
    const iconId =
      dto.iconId === undefined
        ? undefined
        : await this.resolveIconId(workspaceId, dto.iconId);
    const input = {
      name: dto.name,
      iconId,
      color: dto.color,
    };
    return this.prisma.$transaction(async (tx) => {
      await lockLeadTypes(tx, workspaceId);
      return dto.newName === undefined
        ? updateLeadType(tx, workspaceId, input)
        : renameLeadType(tx, workspaceId, { ...input, newName: dto.newName });
    });
  }
  async findOne(userId: string, id: string) {
    const workspaceId = await this.workspace(userId);
    const row = await this.prisma.promo.findFirst({
      where: {
        id,
        workspaceId,
        ...promoChannelVisibleWhere(workspaceId),
      },
      select: promoDetailSelect,
    });
    if (!row) throw new NotFoundException('Promo not found');
    return presentPromo(row);
  }
  /** Everything a new promo points at is checked to be in the user's workspace. */
  async resolveSettings(
    userId: string,
    dto: Pick<
      CreatePromoDto,
      'assignedMemberId' | 'iconId' | 'telegramChannelId' | 'advertiserId'
    >,
  ) {
    const { workspaceId, assignedMemberId } =
      await this.workspaceService.resolveAssignedMemberId(
        userId,
        dto.assignedMemberId,
      );
    const iconId = await this.resolveIconId(workspaceId, dto.iconId);
    if (dto.telegramChannelId)
      await this.validateChannel(workspaceId, dto.telegramChannelId);
    if (dto.advertiserId)
      await this.validateAdvertiser(workspaceId, dto.advertiserId);
    return { workspaceId, assignedMemberId, iconId };
  }
  /** The same checks for a whole batch, before its posts are asked for. */
  async resolveBatchSettings(userId: string, dto: PromoBatchSettingsDto) {
    const resolved = await this.resolveSettings(userId, dto);
    const leads = await leadsFields(this.prisma, resolved.workspaceId, {
      isLeads: dto.isLeads ?? false,
      isClient: dto.isClient ?? false,
      advertiserId: dto.advertiserId,
      leadTypes: dto.leadTypes ?? [],
    });
    return { ...resolved, leads };
  }
  async create(userId: string, dto: CreatePromoDto) {
    const { workspaceId, assignedMemberId, iconId } =
      await this.resolveSettings(userId, dto);
    const createPromo = async (db: Prisma.TransactionClient) => {
      const leads = await leadsFields(db, workspaceId, {
        isLeads: dto.isLeads ?? false,
        isClient: dto.isClient ?? false,
        advertiserId: dto.advertiserId,
        leadTypes: dto.leadTypes ?? [],
      });
      return db.promo.create({
        data: {
          workspaceId,
          ...dto,
          ...leads,
          mediaItems: dto.mediaItems,
          buttonRows: dto.buttonRows,
          iconId,
          assignedMemberId,
          createdByUserId: userId,
          text: dto.text ?? '',
          postPlan: promoPostPlan(dto),
          previewText: promoPreviewText(dto),
          previewImageUrl: promoPreviewImageUrl(dto),
        },
        select: promoDetailSelect,
      });
    };
    const promo = dto.isLeads
      ? await this.prisma.$transaction(async (tx) => {
          await lockLeadTypes(tx, workspaceId);
          return createPromo(tx);
        })
      : await createPromo(this.prisma);
    return presentPromo(promo);
  }
  async update(userId: string, id: string, dto: UpdatePromoDto) {
    const existing = await this.findOne(userId, id);
    const assignedMemberId =
      dto.assignedMemberId === undefined
        ? undefined
        : (
            await this.workspaceService.resolveAssignedMemberId(
              userId,
              dto.assignedMemberId,
            )
          ).assignedMemberId;
    const iconId =
      dto.iconId === undefined
        ? undefined
        : dto.iconId === existing.iconId
          ? existing.iconId
          : await this.resolveIconId(existing.workspaceId, dto.iconId);
    const telegramChannelId =
      dto.telegramChannelId === undefined
        ? existing.telegramChannelId
        : dto.telegramChannelId;
    const content = {
      text: dto.text ?? existing.text,
      plainText:
        dto.plainText !== undefined
          ? dto.plainText
          : dto.text !== undefined
            ? null
            : existing.plainText,
      formattedHtml:
        dto.formattedHtml !== undefined
          ? dto.formattedHtml
          : dto.text !== undefined
            ? null
            : existing.formattedHtml,
      buttonRows: dto.buttonRows ?? existing.buttonRows,
    };
    const contentChanged =
      dto.text !== undefined || dto.plainText !== undefined;
    const mediaChanged =
      dto.mediaItems !== undefined ||
      dto.imageUrls !== undefined ||
      dto.imageData !== undefined;
    if (telegramChannelId)
      await this.validateChannel(existing.workspaceId, telegramChannelId);
    if (dto.advertiserId && dto.advertiserId !== existing.advertiserId)
      await this.validateAdvertiser(existing.workspaceId, dto.advertiserId);
    const promo = await this.prisma.$transaction(async (tx) => {
      // Take the catalog lock before the row lock, matching rename order.
      await lockLeadTypes(tx, existing.workspaceId);
      // The leads rule spans fields that parallel edits change apart, so it is
      // checked against the row while nobody else can change it.
      await tx.$queryRaw`SELECT 1 FROM "Promo" WHERE "id" = ${id} FOR UPDATE`;
      const stored = await tx.promo.findUniqueOrThrow({
        where: { id },
        select: {
          isLeads: true,
          isClient: true,
          advertiserId: true,
          leadTypes: true,
          text: true,
          imageData: true,
          imageUrls: true,
          mediaItems: true,
        },
      });
      const leads = await leadsFields(tx, existing.workspaceId, {
        isLeads: dto.isLeads ?? stored.isLeads,
        isClient: dto.isClient ?? stored.isClient,
        advertiserId:
          dto.advertiserId === undefined
            ? stored.advertiserId
            : dto.advertiserId,
        leadTypes: dto.leadTypes ?? stored.leadTypes,
      });
      return tx.promo.update({
        where: { id },
        data: {
          ...dto,
          // The post is read under the same lock, so a parallel edit cannot leave both.
          postPlan: promoPostPlan(dto, stored),
          // Only what the edit carries: a rename must not undo someone's types.
          isLeads: dto.isLeads === undefined ? undefined : leads.isLeads,
          leadTypes:
            dto.leadTypes === undefined && dto.isLeads !== false
              ? undefined
              : leads.leadTypes,
          mediaItems: dto.mediaItems,
          buttonRows: dto.buttonRows,
          imageData:
            dto.imageData !== undefined
              ? dto.imageData
              : dto.mediaItems !== undefined || dto.imageUrls !== undefined
                ? null
                : undefined,
          iconId,
          assignedMemberId,
          previewText: contentChanged ? promoPreviewText(content) : undefined,
          previewImageUrl: mediaChanged
            ? promoPreviewImageUrl({
                mediaItems: dto.mediaItems ?? existing.mediaItems,
                imageUrls: dto.imageUrls ?? existing.imageUrls,
                imageData:
                  dto.imageData !== undefined
                    ? dto.imageData
                    : dto.mediaItems !== undefined ||
                        dto.imageUrls !== undefined
                      ? null
                      : existing.imageData,
              })
            : undefined,
        },
        select: promoDetailSelect,
      });
    });
    return presentPromo(promo);
  }
  async remove(userId: string, id: string) {
    await this.findOne(userId, id);
    return this.prisma.promo.delete({ where: { id } });
  }

  async setArchived(userId: string, id: string, archived: boolean) {
    await this.findOne(userId, id);
    const promo = await this.prisma.promo.update({
      where: { id },
      data: { archivedAt: archived ? new Date() : null },
      select: promoDetailSelect,
    });
    return presentPromo(promo);
  }

  async uploadPromoImage(file: Express.Multer.File) {
    const image = assertImageUpload(file, PROMO_IMAGE_MAX_BYTES);
    const keyId = this.configService.get<string>('B2_KEY_ID')?.trim();
    const appKey = this.configService.get<string>('B2_APP_KEY')?.trim();
    const bucketName = this.configService.get<string>('B2_BUCKET_NAME')?.trim();
    const endpoint = this.configService.get<string>('B2_ENDPOINT')?.trim();

    if (!keyId || !appKey || !bucketName) {
      throw new InternalServerErrorException(
        'B2 env vars missing: B2_KEY_ID, B2_APP_KEY, B2_BUCKET_NAME',
      );
    }

    const authHeader = Buffer.from(`${keyId}:${appKey}`).toString('base64');
    const authRes = await fetch(
      'https://api.backblazeb2.com/b2api/v2/b2_authorize_account',
      {
        method: 'GET',
        headers: { Authorization: `Basic ${authHeader}` },
      },
    );
    if (!authRes.ok) {
      throw new InternalServerErrorException(
        'Failed to authorize Backblaze B2',
      );
    }
    const authData = (await authRes.json()) as {
      apiUrl: string;
      authorizationToken: string;
      downloadUrl: string;
      accountId: string;
    };

    const listBucketsRes = await fetch(
      `${authData.apiUrl}/b2api/v2/b2_list_buckets`,
      {
        method: 'POST',
        headers: {
          Authorization: authData.authorizationToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          accountId: authData.accountId,
          bucketName,
        }),
      },
    );
    if (!listBucketsRes.ok) {
      throw new InternalServerErrorException('Failed to resolve B2 bucket');
    }
    const listBucketsData = (await listBucketsRes.json()) as {
      buckets?: Array<{ bucketId: string; bucketName: string }>;
    };
    const bucket = listBucketsData.buckets?.find(
      (b) => b.bucketName === bucketName,
    );
    if (!bucket?.bucketId) {
      throw new InternalServerErrorException(
        `B2 bucket not found: ${bucketName}`,
      );
    }

    const uploadUrlRes = await fetch(
      `${authData.apiUrl}/b2api/v2/b2_get_upload_url`,
      {
        method: 'POST',
        headers: {
          Authorization: authData.authorizationToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ bucketId: bucket.bucketId }),
      },
    );
    if (!uploadUrlRes.ok) {
      throw new InternalServerErrorException('Failed to get B2 upload URL');
    }
    const uploadUrlData = (await uploadUrlRes.json()) as {
      uploadUrl: string;
      authorizationToken: string;
    };

    const fileName = `promos/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${image.extension}`;

    const uploadRes = await fetch(uploadUrlData.uploadUrl, {
      method: 'POST',
      headers: {
        Authorization: uploadUrlData.authorizationToken,
        'X-Bz-File-Name': encodeURIComponent(fileName),
        'Content-Type': image.mime,
        'Content-Length': String(file.buffer.length),
        'X-Bz-Content-Sha1': 'do_not_verify',
      },
      body: new Uint8Array(file.buffer),
    });
    if (!uploadRes.ok) {
      throw new InternalServerErrorException('Failed to upload image to B2');
    }

    if (!endpoint) {
      return `${authData.downloadUrl}/file/${bucketName}/${fileName}`;
    }

    const cleanEndpoint = endpoint.replace(/\/+$/, '');
    const s3HostLike = /(^https?:\/\/)?s3\./i.test(cleanEndpoint);
    const hasBucketInPath = new RegExp(`/${bucketName}(/|$)`, 'i').test(
      cleanEndpoint,
    );

    // Backblaze S3 endpoint usually needs bucket in URL path.
    if (s3HostLike && !hasBucketInPath) {
      return `${cleanEndpoint}/${bucketName}/${fileName}`;
    }

    return `${cleanEndpoint}/${fileName}`;
  }

  private async resolveIconId(
    workspaceId: string,
    rawIconId: string | null | undefined,
  ) {
    const iconId = rawIconId?.trim() || null;
    if (!iconId) return null;
    const icon = await this.prisma.icon.findFirst({
      where: {
        id: iconId,
        OR: [{ workspaceId }, { workspaceId: null }],
      },
      select: { id: true },
    });
    if (!icon) throw new NotFoundException('Icon not found');
    return iconId;
  }
}
