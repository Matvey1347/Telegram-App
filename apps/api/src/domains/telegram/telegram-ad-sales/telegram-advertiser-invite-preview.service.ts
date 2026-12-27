import { Injectable } from '@nestjs/common';
import { TelegramUserAccountStatus } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  TelegramCrmAccountSessionService,
  crmRuntimeAccountSelect,
} from '../telegram-crm/telegram-crm-account-session.service';
import { TelegramInvitePageService } from '@api/telegram/shared/invites/telegram-invite-page.service';
import { TelegramInvitePreviewAdapter } from '@api/telegram/shared/mtproto/telegram-invite-preview.adapter';

@Injectable()
export class TelegramAdvertiserInvitePreviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pages: TelegramInvitePageService,
    private readonly sessions: TelegramCrmAccountSessionService,
    private readonly telegram: TelegramInvitePreviewAdapter,
  ) {}

  async read(workspaceId: string, lead: string) {
    const page = await this.pages.read(lead);
    if (
      !/^\+[\w-]{8,64}$/.test(lead) ||
      (page?.photoUrl && page.subscribers !== null)
    )
      return page;
    const account = await this.prisma.telegramUserAccountIntegration.findFirst({
      where: {
        workspaceId,
        isActive: true,
        status: TelegramUserAccountStatus.connected,
        mtprotoPublishingEnabled: false,
        isPriorityPublisher: false,
        sessionEncrypted: { not: null },
        sessionIv: { not: null },
        sessionAuthTag: { not: null },
      },
      orderBy: { id: 'asc' },
      select: crmRuntimeAccountSelect,
    });
    if (!account) return page;
    try {
      const preview = await this.telegram.read(
        this.sessions.credentials(account),
        lead.slice(1),
      );
      if (!page) return preview;
      return {
        title: page.title,
        photoUrl: page.photoUrl ?? preview?.photoUrl ?? null,
        subscribers: page.subscribers ?? preview?.subscribers ?? null,
      };
    } catch {
      return page;
    }
  }
}
