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
    if (page || !/^\+[\w-]{8,64}$/.test(lead)) return page;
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
    if (!account) return null;
    try {
      return await this.telegram.read(
        this.sessions.credentials(account),
        lead.slice(1),
      );
    } catch {
      return null;
    }
  }
}
