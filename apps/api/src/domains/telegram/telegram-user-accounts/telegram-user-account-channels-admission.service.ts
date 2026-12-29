import { Injectable, NotFoundException } from '@nestjs/common';
import type { WorkspaceJobAdmission } from '@telegram-system/shared';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceJobsService } from '../../operations/workspace-jobs/workspace-jobs.service';
import type { ImportUserAccountChannelsJobDto } from './dto';
import {
  ACCOUNT_CHANNELS_KIND,
  type AccountChannelsPayload,
} from './telegram-user-account-channels-job';

/** Accepts the channels chosen from an account as a job. */
@Injectable()
export class TelegramUserAccountChannelsAdmissionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
    private readonly jobs: WorkspaceJobsService,
  ) {}

  async admit(
    userId: string,
    accountId: string,
    dto: ImportUserAccountChannelsJobDto,
    idempotencyKey: string | undefined,
  ): Promise<WorkspaceJobAdmission> {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    const chosen = new Map<
      string,
      AccountChannelsPayload['channels'][number]
    >();
    // A validated body is a class instance; a job keeps plain data.
    for (const { title, ...item } of dto.channels) {
      const id = item.telegramChannelId;
      if (!chosen.has(id)) chosen.set(id, { item, title: title ?? id });
    }
    const payload: AccountChannelsPayload = { channels: [...chosen.values()] };
    const request = {
      workspaceId,
      actorUserId: userId,
      kind: ACCOUNT_CHANNELS_KIND,
      idempotencyKey,
      fingerprint: { accountId, ...payload },
    } as const;
    const replay = await this.jobs.findReplay(request);
    if (replay) return replay;
    const account = await this.prisma.telegramUserAccountIntegration.findFirst({
      where: { id: accountId, workspaceId, isActive: true },
      select: { label: true, username: true },
    });
    if (!account) {
      throw new NotFoundException('Telegram user account not found');
    }
    return this.jobs.admit({
      ...request,
      subject: {
        type: 'TELEGRAM_USER_ACCOUNT',
        id: accountId,
        title: account.username ? `@${account.username}` : account.label,
      },
      payload,
      total: payload.channels.length,
      phase: 'SYNCING',
    });
  }
}
