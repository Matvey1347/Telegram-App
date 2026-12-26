import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  normalizeClientLink,
  type TelegramAdvertiserLink,
  type TelegramAdvertiserLinkInput,
} from '@telegram-system/shared';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  compareByFreshness,
  linkUsage,
} from './telegram-advertiser-link-usage';

const linkSelect = {
  id: true,
  advertiserId: true,
  channelName: true,
  addedOn: true,
  url: true,
  archivedAt: true,
  placements: {
    select: {
      status: true,
      scheduledAt: true,
      publishedAt: true,
      sale: { select: { status: true } },
    },
  },
} satisfies Prisma.TelegramAdvertiserLinkSelect;

type LinkRow = Prisma.TelegramAdvertiserLinkGetPayload<{
  select: typeof linkSelect;
}>;

function present(row: LinkRow, now: Date): TelegramAdvertiserLink {
  const usage = linkUsage(row.placements, now);
  return {
    id: row.id,
    advertiserId: row.advertiserId,
    channelName: row.channelName,
    addedOn: row.addedOn.toISOString().slice(0, 10),
    url: row.url,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    lastUsedAt: usage.lastUsedAt?.toISOString() ?? null,
    plannedAt: usage.plannedAt?.toISOString() ?? null,
  };
}

function linkValues(input: Partial<TelegramAdvertiserLinkInput>) {
  const data: {
    channelName?: string;
    url?: string;
    normalizedUrl?: string;
    addedOn?: Date;
  } = {};
  if (input.channelName !== undefined) {
    data.channelName = input.channelName.trim();
    if (!data.channelName)
      throw new BadRequestException('Channel name is required');
  }
  if (input.url !== undefined) {
    const normalizedUrl = normalizeClientLink(input.url);
    if (!normalizedUrl) throw new BadRequestException('This is not a link');
    data.url = input.url.trim();
    data.normalizedUrl = normalizedUrl;
  }
  if (input.addedOn !== undefined) data.addedOn = new Date(input.addedOn);
  return data;
}

const duplicate = () =>
  new ConflictException('This client already has this link');
const isDuplicate = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002';

/** The links a client gave us; the caller has already checked CRM access. */
@Injectable()
export class TelegramAdvertiserLinksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceService: WorkspaceService,
  ) {}

  async list(
    userId: string,
    advertiserId: string,
    now = new Date(),
    archived = false,
  ) {
    const workspaceId = await this.client(userId, advertiserId);
    const rows = await this.prisma.telegramAdvertiserLink.findMany({
      where: {
        workspaceId,
        advertiserId,
        archivedAt: archived ? { not: null } : null,
      },
      select: linkSelect,
      orderBy: [{ addedOn: 'desc' }, { id: 'desc' }],
    });
    return rows
      .map((row) => ({ row, usage: linkUsage(row.placements, now) }))
      .sort((a, b) => compareByFreshness(a.usage, b.usage))
      .map(({ row }) => present(row, now));
  }

  /** Adding a link the client had before brings it back with its history. */
  async create(
    userId: string,
    advertiserId: string,
    input: TelegramAdvertiserLinkInput,
  ) {
    const workspaceId = await this.client(userId, advertiserId);
    const data = linkValues({
      ...input,
      addedOn: input.addedOn ?? new Date().toISOString().slice(0, 10),
    }) as Required<ReturnType<typeof linkValues>>;
    const restored =
      await this.prisma.telegramAdvertiserLink.updateManyAndReturn({
        where: {
          workspaceId,
          advertiserId,
          normalizedUrl: data.normalizedUrl,
          archivedAt: { not: null },
        },
        data: { ...data, archivedAt: null },
        select: { id: true },
      });
    if (restored[0]) return this.one(workspaceId, advertiserId, restored[0].id);
    try {
      const created = await this.prisma.telegramAdvertiserLink.create({
        data: {
          ...data,
          workspaceId,
          advertiserId,
          createdByUserId: userId,
        },
        select: { id: true },
      });
      return this.one(workspaceId, advertiserId, created.id);
    } catch (error) {
      throw isDuplicate(error) ? duplicate() : error;
    }
  }

  async update(
    userId: string,
    advertiserId: string,
    linkId: string,
    input: Partial<TelegramAdvertiserLinkInput>,
  ) {
    const workspaceId = await this.client(userId, advertiserId);
    await this.write(workspaceId, advertiserId, linkId, linkValues(input));
    return this.one(workspaceId, advertiserId, linkId);
  }

  async setArchived(
    userId: string,
    advertiserId: string,
    linkId: string,
    archived: boolean,
  ) {
    const workspaceId = await this.client(userId, advertiserId);
    await this.write(workspaceId, advertiserId, linkId, {
      archivedAt: archived ? new Date() : null,
    });
    return this.one(workspaceId, advertiserId, linkId);
  }

  private async write(
    workspaceId: string,
    advertiserId: string,
    id: string,
    data: Prisma.TelegramAdvertiserLinkUpdateManyMutationInput,
  ) {
    try {
      const { count } = await this.prisma.telegramAdvertiserLink.updateMany({
        where: { id, workspaceId, advertiserId },
        data,
      });
      if (!count) throw new NotFoundException('Link not found');
    } catch (error) {
      throw isDuplicate(error) ? duplicate() : error;
    }
  }

  private async one(workspaceId: string, advertiserId: string, id: string) {
    const row = await this.prisma.telegramAdvertiserLink.findFirstOrThrow({
      where: { id, workspaceId, advertiserId },
      select: linkSelect,
    });
    return present(row, new Date());
  }

  private async client(userId: string, advertiserId: string) {
    const workspaceId =
      await this.workspaceService.resolveWorkspaceIdForUser(userId);
    const advertiser = await this.prisma.telegramAdvertiser.findFirst({
      where: { id: advertiserId, workspaceId },
      select: { id: true },
    });
    if (!advertiser) throw new NotFoundException('Client not found');
    return workspaceId;
  }
}
