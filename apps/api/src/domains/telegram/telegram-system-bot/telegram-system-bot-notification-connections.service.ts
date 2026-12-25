import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { TelegramSystemBotConfigService } from './telegram-system-bot-config.service';
import { TelegramSystemBotNotificationAvatarService } from './telegram-system-bot-notification-avatar.service';

@Injectable()
export class TelegramSystemBotNotificationConnectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: TelegramSystemBotConfigService,
    @Optional() private readonly avatars?: TelegramSystemBotNotificationAvatarService,
  ) {}

  async notificationGroupStatus(workspaceId: string, userId: string) {
    await this.requireWorkspaceManager(workspaceId, userId);
    const workspace = await this.prisma.workspace.findUniqueOrThrow({
      where: { id: workspaceId },
      select: {
        telegramNotificationChatId: true,
        telegramNotificationChatTitle: true,
        telegramNotificationLinkTokenHash: true,
        telegramNotificationLinkExpiresAt: true,
      },
    });
    return {
      connected: Boolean(workspace.telegramNotificationChatId),
      chatTitle: workspace.telegramNotificationChatTitle,
      photoUrl: await this.avatars?.get('group', workspace.telegramNotificationChatId) ?? null,
      linkPending: Boolean(workspace.telegramNotificationLinkTokenHash && workspace.telegramNotificationLinkExpiresAt && workspace.telegramNotificationLinkExpiresAt > new Date()),
      botUsername: this.config.username,
      runtimeEnvironment: this.config.environment,
      botRuntimes: this.config.dashboardRuntimes().map((runtime) => ({
        environment: runtime.environment,
        username: runtime.username,
        selected: runtime.selected,
      })),
    };
  }

  async createNotificationGroupLink(workspaceId: string, userId: string) {
    await this.requireWorkspaceManager(workspaceId, userId);
    this.requireConfiguredBot();
    const token = randomBytes(24).toString('base64url');
    const expiresAt = new Date(Date.now() + 15 * 60_000);
    await this.prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        telegramNotificationLinkTokenHash: this.config.hashLinkToken(token),
        telegramNotificationLinkExpiresAt: expiresAt,
      },
    });
    return {
      token,
      botUsername: this.config.username!,
      expiresAt: expiresAt.toISOString(),
      botRuntimes: this.dashboardRuntimes(),
    };
  }

  async consumeNotificationGroupLink(
    token: string,
    chatId: string,
    chatTitle: string | undefined,
  ) {
    const tokenHash = this.config.hashLinkToken(token);
    const workspace = await this.prisma.workspace.findFirst({
      where: {
        telegramNotificationLinkTokenHash: tokenHash,
        telegramNotificationLinkExpiresAt: { gt: new Date() },
      },
      select: { id: true, publicationCheckDestination: true },
    });
    if (!workspace) return false;
    const linked = await this.prisma.workspace.updateMany({
      where: {
        id: workspace.id,
        telegramNotificationLinkTokenHash: tokenHash,
        telegramNotificationLinkExpiresAt: { gt: new Date() },
      },
      data: {
        telegramNotificationChatId: chatId,
        telegramNotificationChatTitle: chatTitle?.slice(0, 255) ?? null,
        telegramNotificationLinkTokenHash: null,
        telegramNotificationLinkExpiresAt: null,
        // Arms the daily publication check for the newly linked group. A personal
        // or disabled route keeps its own schedule.
        ...(workspace.publicationCheckDestination === 'TELEGRAM_GROUP' && {
          publicationCheckDueAt: new Date(),
        }),
      },
    });
    if (linked.count === 1)
      notifyScheduledTaskDueWorkChanged('telegram.channel_reminders.due');
    return linked.count === 1;
  }

  async disconnectNotificationGroup(workspaceId: string, userId: string) {
    await this.requireWorkspaceManager(workspaceId, userId);
    await this.prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        telegramNotificationChatId: null,
        telegramNotificationChatTitle: null,
        telegramNotificationLinkTokenHash: null,
        telegramNotificationLinkExpiresAt: null,
      },
    });
    return { success: true };
  }

  async notificationAccountStatus(workspaceId: string, userId: string) {
    await this.requireWorkspaceManager(workspaceId, userId);
    const workspace = await this.prisma.workspace.findUniqueOrThrow({
      where: { id: workspaceId },
      select: {
        telegramNotificationUserId: true,
        telegramNotificationUserChatId: true,
        telegramNotificationUserName: true,
        telegramNotificationAccountLinkTokenHash: true,
        telegramNotificationAccountLinkExpiresAt: true,
        telegramNotificationAccountLinkTelegramUserId: true,
      },
    });
    return {
      connected: Boolean(workspace.telegramNotificationUserChatId),
      telegramUserId: workspace.telegramNotificationUserId,
      telegramUsername: workspace.telegramNotificationUserName?.startsWith('@')
        ? workspace.telegramNotificationUserName.slice(1)
        : null,
      displayName: workspace.telegramNotificationUserName,
      photoUrl: await this.avatars?.get('user', workspace.telegramNotificationUserId) ?? null,
      linkPending: Boolean(workspace.telegramNotificationAccountLinkTokenHash && workspace.telegramNotificationAccountLinkExpiresAt && workspace.telegramNotificationAccountLinkExpiresAt > new Date() && !workspace.telegramNotificationAccountLinkTelegramUserId),
      botUsername: this.config.username,
      runtimeEnvironment: this.config.environment,
      botRuntimes: this.dashboardRuntimes(),
    };
  }

  async createNotificationAccountLink(workspaceId: string, userId: string) {
    await this.requireWorkspaceManager(workspaceId, userId);
    this.requireConfiguredBot();
    const token = randomBytes(24).toString('base64url');
    const expiresAt = new Date(Date.now() + 15 * 60_000);
    await this.prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        telegramNotificationAccountLinkTokenHash:
          this.config.hashLinkToken(token),
        telegramNotificationAccountLinkExpiresAt: expiresAt,
        telegramNotificationAccountLinkTelegramUserId: null,
      },
    });
    return {
      token,
      botUsername: this.config.username!,
      expiresAt: expiresAt.toISOString(),
      runtimeEnvironment: this.config.environment,
      botRuntimes: this.dashboardRuntimes(),
    };
  }

  async consumeNotificationAccountLink(input: {
    token: string;
    telegramUserId: string;
    telegramChatId: string;
    username?: string;
    firstName?: string;
    lastName?: string;
  }) {
    if (input.telegramUserId !== input.telegramChatId) return false;
    const tokenHash = this.config.hashLinkToken(input.token);
    const where = {
      telegramNotificationAccountLinkTokenHash: tokenHash,
      telegramNotificationAccountLinkExpiresAt: { gt: new Date() },
    };
    const workspace = await this.prisma.workspace.findFirst({
      where,
      select: {
        id: true,
        telegramNotificationAccountLinkTelegramUserId: true,
      },
    });
    if (!workspace) return false;
    if (workspace.telegramNotificationAccountLinkTelegramUserId)
      return (
        workspace.telegramNotificationAccountLinkTelegramUserId ===
        input.telegramUserId
      );

    const displayName = input.username
      ? `@${input.username}`
      : [input.firstName, input.lastName].filter(Boolean).join(' ') || null;
    const linked = await this.prisma.workspace.updateMany({
      where: {
        id: workspace.id,
        ...where,
        telegramNotificationAccountLinkTelegramUserId: null,
      },
      data: {
        telegramNotificationUserId: input.telegramUserId,
        telegramNotificationUserChatId: input.telegramChatId,
        telegramNotificationUserName: displayName,
        telegramNotificationAccountLinkTelegramUserId: input.telegramUserId,
      },
    });
    if (linked.count === 1) {
      // A daily check routed to this personal chat may already be due.
      notifyScheduledTaskDueWorkChanged('telegram.channel_reminders.due');
      return true;
    }

    // The same Telegram account may start dev and production bots at once.
    const afterRace = await this.prisma.workspace.findFirst({
      where,
      select: { telegramNotificationAccountLinkTelegramUserId: true },
    });
    return (
      afterRace?.telegramNotificationAccountLinkTelegramUserId ===
      input.telegramUserId
    );
  }

  async disconnectNotificationAccount(workspaceId: string, userId: string) {
    await this.requireWorkspaceManager(workspaceId, userId);
    await this.prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        telegramNotificationUserId: null,
        telegramNotificationUserChatId: null,
        telegramNotificationUserName: null,
        telegramNotificationAccountLinkTokenHash: null,
        telegramNotificationAccountLinkExpiresAt: null,
        telegramNotificationAccountLinkTelegramUserId: null,
      },
    });
    return { success: true };
  }

  private requireConfiguredBot() {
    if (!this.config.configured || !this.config.username)
      throw new BadRequestException('System bot is not configured.');
  }

  private dashboardRuntimes() {
    return this.config.dashboardRuntimes().map((runtime) => ({
      environment: runtime.environment,
      username: runtime.username,
      selected: runtime.selected,
    }));
  }

  private async requireWorkspaceManager(workspaceId: string, userId: string) {
    const member = await this.prisma.workspaceMember.findFirst({
      where: { workspaceId, userId },
      select: { role: true },
    });
    if (!member) throw new NotFoundException('Workspace is not available.');
    if (member.role !== 'owner' && member.role !== 'admin')
      throw new ForbiddenException('Workspace management permission required.');
  }
}
