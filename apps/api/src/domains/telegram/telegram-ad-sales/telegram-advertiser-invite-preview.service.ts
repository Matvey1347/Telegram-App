import { Injectable } from '@nestjs/common';
import { TelegramUserAccountStatus } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  TelegramCrmAccountSessionService,
  crmRuntimeAccountSelect,
} from '../telegram-crm/telegram-crm-account-session.service';
import { TelegramInvitePageService } from '@api/telegram/shared/invites/telegram-invite-page.service';
import { TelegramInvitePreviewAdapter } from '@api/telegram/shared/mtproto/telegram-invite-preview.adapter';
import { TelegramInviteProbeGuard } from './telegram-invite-probe-guard';

@Injectable()
export class TelegramAdvertiserInvitePreviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pages: TelegramInvitePageService,
    private readonly sessions: TelegramCrmAccountSessionService,
    private readonly telegram: TelegramInvitePreviewAdapter,
    private readonly guard: TelegramInviteProbeGuard,
  ) {}

  async read(workspaceId: string, lead: string) {
    const page = await this.pages.read(lead);
    if (
      !/^\+[\w-]{8,64}$/.test(lead) ||
      (page?.photoUrl && page.subscribers !== null)
    )
      return page;
    const reservation = await this.guard.reserve(workspaceId).catch(() => null);
    if (!reservation) return page;
    const release = () =>
      this.guard.release(workspaceId, reservation.id, reservation.token);
    let submitted = false;
    try {
      const account =
        await this.prisma.telegramUserAccountIntegration.findFirst({
          where: {
            workspaceId,
            id: reservation.id,
            inviteProbeToken: reservation.token,
          isActive: true,
          status: TelegramUserAccountStatus.connected,
            mtprotoPublishingEnabled: false,
            isPriorityPublisher: false,
          },
          select: crmRuntimeAccountSelect,
        });
      if (!account) return page;
      const credentials = this.sessions.credentials(account);
      submitted = true;
      const preview = await this.telegram.read(
        credentials,
        lead.slice(1),
        release,
      );
      if (!page) return preview;
      return {
        title: page.title,
        photoUrl: page.photoUrl ?? preview?.photoUrl ?? null,
        subscribers: page.subscribers ?? preview?.subscribers ?? null,
      };
    } catch {
      return page;
    } finally {
      if (!submitted) await release();
    }
  }
}
