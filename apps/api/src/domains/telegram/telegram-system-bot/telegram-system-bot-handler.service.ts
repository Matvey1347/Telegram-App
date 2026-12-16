import { nexeloqIconFallback as nxIcon } from '@telegram-system/shared';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { TelegramBotApiClient } from '@api/telegram/shared/bot/telegram-bot-api.client';
import { sendTelegramCustomEmojiHtml } from '@api/telegram/shared/bot/telegram-custom-emoji-html-send';
import { TelegramSystemBotConfigService } from './telegram-system-bot-config.service';
import { TelegramSystemBotConnectionsService } from './telegram-system-bot-connections.service';
import { TelegramSystemBotNotificationConnectionsService } from './telegram-system-bot-notification-connections.service';
import { TelegramSystemBotDomainGatewayService } from './telegram-system-bot-domain-gateway.service';
import { TelegramSystemBotFinanceHandlerService } from './telegram-system-bot-finance-handler.service';
import { sanitizeOperationalError } from '../../../common/security/operational-error';
import {
  renderSystemBotStats,
  systemBotEmoji,
} from './telegram-system-bot-presentation';
import { TelegramSystemBotPostFlowService } from './telegram-system-bot-post-flow.service';
import { TelegramSystemBotAdSaleFlowService } from './telegram-system-bot-ad-sale-flow.service';
import { TelegramSystemBotPostsService } from './telegram-system-bot-posts.service';
import {
  SYSTEM_BOT_HELP_TEXT,
  systemBotMenuPayload,
} from './telegram-system-bot-menu';
import { compactSystemBotInlineKeyboard } from './telegram-system-bot-inline-keyboard';
import { TelegramSystemBotChannelAccessService } from './telegram-system-bot-channel-access.service';
import { TelegramSystemBotWorkspaceFlowService } from './telegram-system-bot-workspace-flow.service';
import { TelegramSystemBotPostImportService } from './telegram-system-bot-post-import.service';
import { TelegramSystemBotPromoFlowService } from './telegram-system-bot-promo-flow.service';
import {
  resolveSystemBotAction,
  systemBotWorkflowScope,
  type SystemBotAuthorizedConnection,
  type TelegramSystemBotAction,
  type TelegramSystemBotUpdate,
} from './telegram-system-bot-action-context';

export type { TelegramSystemBotUpdate } from './telegram-system-bot-action-context';

@Injectable()
export class TelegramSystemBotHandlerService {
  private readonly logger = new Logger(TelegramSystemBotHandlerService.name);
  constructor(
    private readonly config: TelegramSystemBotConfigService,
    private readonly api: TelegramBotApiClient,
    private readonly connections: TelegramSystemBotConnectionsService,
    private readonly domain: TelegramSystemBotDomainGatewayService,
    private readonly finance: TelegramSystemBotFinanceHandlerService,
    @Optional()
    private readonly postFlow?: TelegramSystemBotPostFlowService,
    @Optional()
    private readonly adSaleFlow?: TelegramSystemBotAdSaleFlowService,
    @Optional()
    private readonly posts?: TelegramSystemBotPostsService,
    @Optional()
    private readonly channelAccess?: TelegramSystemBotChannelAccessService,
    @Optional()
    private readonly workspaceFlow?: TelegramSystemBotWorkspaceFlowService,
    @Optional()
    private readonly postImport?: TelegramSystemBotPostImportService,
    @Optional()
    private readonly notificationConnections?: TelegramSystemBotNotificationConnectionsService,
    @Optional()
    private readonly promoFlow?: TelegramSystemBotPromoFlowService,
  ) {}

  async handle(update: TelegramSystemBotUpdate) {
    if (update.my_chat_member)
      return this.channelAccess?.handleMyChatMember(update.my_chat_member);
    if (!this.config.token) return;
    const groupLink =
      /^\/connect_workspace(?:@(\w+))?\s+([A-Za-z0-9_-]{20,})\s*$/.exec(
        update.message?.text?.trim() ?? '',
      );
    const group = update.message?.chat;
    if (
      groupLink?.[1] &&
      groupLink[1].toLowerCase() !==
        this.config.username?.replace(/^@/, '').toLowerCase()
    )
      return;
    if (
      groupLink &&
      group?.id !== undefined &&
      (group.type === 'group' || group.type === 'supergroup')
    ) {
      const connected =
        await this.notificationConnections?.consumeNotificationGroupLink(
          groupLink[2],
          String(group.id),
          group.title,
        );
      return this.api.sendMessage(this.config.token, {
        chat_id: String(group.id),
        text: connected
          ? `${nxIcon('successful')} This group is now connected to workspace notifications.`
          : `${nxIcon('error')} This link is invalid or expired. Create a new link from workspace settings.`,
      });
    }
    const accountLink =
      /^\/start(?:@\w+)?\s+workspace_notify_([A-Za-z0-9_-]{20,})\s*$/.exec(
        update.message?.text?.trim() ?? '',
      );
    if (
      accountLink &&
      group?.type === 'private' &&
      group.id !== undefined &&
      update.message?.from?.id !== undefined &&
      String(group.id) === String(update.message.from.id)
    ) {
      const linked =
        await this.notificationConnections?.consumeNotificationAccountLink({
          token: accountLink[1],
          telegramUserId: String(update.message.from.id),
          telegramChatId: String(group.id),
          username: update.message.from.username,
          firstName: update.message.from.first_name,
          lastName: update.message.from.last_name,
        });
      return this.api.sendMessage(this.config.token, {
        chat_id: String(group.id),
        text: linked
          ? `${nxIcon('successful')} This Telegram account is now connected to workspace notifications.`
          : `${nxIcon('error')} This link is invalid or expired. Create a new link from workspace settings.`,
      });
    }
    const action = resolveSystemBotAction(update);
    if (!action) return;
    const { actor, telegramUserId, chatId, command, callback } = action;
    if (action.callbackQueryId) {
      await this.api.answerCallbackQuery(this.config.token, {
        callback_query_id: action.callbackQueryId,
      });
    }
    if (command === '/help') return this.help(chatId);
    if (command?.startsWith('/start'))
      return this.start(telegramUserId, chatId, actor, command);
    // Weekday labels in the content-plan grid are informational, not actions.
    // Do not start a typing/loading cycle for their no-op callback.
    if (callback === 'posts:noop') return;
    this.sendTyping(chatId);
    try {
      const connection =
        await this.connections.requireEnabledConnection(telegramUserId);
      if (
        callback?.startsWith('workspace:') &&
        !['workspace:new', 'workspace:edit'].includes(callback)
      ) {
        const switched = await this.connections.switchWorkspace(
          connection,
          callback.slice('workspace:'.length),
        );
        return this.workspaceMenu(chatId, switched, action.callbackMessageId);
      }
      if (
        command === '/settings' ||
        command === '/workspace' ||
        callback === 'settings' ||
        callback === 'workspace'
      )
        return this.workspaceMenu(chatId, connection);
      const workspace =
        await this.connections.requireCurrentWorkspace(connection);
      const workflowScope = systemBotWorkflowScope(
        chatId,
        connection,
        workspace,
      );
      if (callback === 'workspace:new')
        return this.workspaceFlow?.beginCreate(
          workflowScope,
          action.callbackMessageId,
        );
      if (callback === 'workspace:edit')
        return this.workspaceFlow?.beginEdit(
          workflowScope,
          workspace.workspace.name,
          action.callbackMessageId,
          workspace.workspace.avatarIcon?.type === 'image'
            ? workspace.workspace.avatarIcon.imageUrl
              ? `image:${workspace.workspace.avatarIcon.imageUrl}`
              : undefined
            : (workspace.workspace.avatarIcon?.emoji ?? undefined),
        );
      if (callback && this.workspaceFlow?.isCallback(callback)) {
        const result = await this.workspaceFlow.callback(
          workflowScope,
          callback,
        );
        if (this.workspaceFlow.isWorkspaceMenuNavigation(result))
          return this.workspaceMenu(chatId, connection, result.messageId);
        return result;
      }
      if (command === '/sync' || callback === 'sync')
        return this.sync(chatId, connection.userId, workspace.workspaceId);
      if (callback?.startsWith('channel:sync:'))
        return this.syncChannel(
          chatId,
          connection.userId,
          workspace.workspaceId,
          connection.telegramUserId,
          callback.slice('channel:sync:'.length),
        );
      if (callback?.startsWith('channel:view:'))
        return this.channelAccess?.detail(
          chatId,
          workspace.workspaceId,
          callback.slice('channel:view:'.length),
          workspace.workspace.timezone,
        );
      if (callback?.startsWith('channel:access:'))
        return this.channelAccess?.auditAndSend(
          chatId,
          workspace.workspaceId,
          callback.slice('channel:access:'.length),
        );
      if (command === '/stats' || callback === 'stats')
        return this.stats(
          chatId,
          workspace.workspaceId,
          workspace.workspace.name,
        );
      if (command === '/finance' || callback === 'finance')
        return this.finance.menu(chatId);
      if (command === '/posts') return this.posts?.open(workflowScope);
      if (command === '/post' || callback === 'post')
        return this.postFlow?.begin(workflowScope);
      if (command === '/adsale' || callback === 'adsale')
        return this.adSaleFlow?.begin(workflowScope);
      if (command === '/promo' || callback === 'promo')
        return this.promoFlow?.begin(workflowScope);
      if (callback && this.promoFlow?.isCallback(callback))
        return this.promoFlow.callback(workflowScope, callback);
      if (callback && this.postFlow?.isCallback(callback))
        return this.postFlow.callback(workflowScope, callback);
      if (callback && this.adSaleFlow?.isCallback(callback))
        return this.adSaleFlow.callback(workflowScope, callback);
      if (callback && this.postImport?.isCallback(callback))
        return this.postImport.callback(workflowScope, callback);
      if (callback === 'posts:add' || callback === 'posts:new')
        return this.postFlow?.begin(workflowScope, action.callbackMessageId);
      if (callback?.startsWith('posts:edit:')) {
        const [, , channelIndex, postId] = callback.split(':');
        return this.postFlow?.beginExisting(
          workflowScope,
          Number(channelIndex),
          postId,
          action.callbackMessageId,
        );
      }
      if (callback && this.posts?.isCallback(callback))
        return this.posts.callback(
          workflowScope,
          callback,
          action.callbackMessageId,
        );
      if (callback?.startsWith('finance:'))
        return this.finance.callback({
          chatId,
          connectionId: connection.id,
          userId: connection.userId,
          workspaceId: workspace.workspaceId,
          callback,
          messageId: action.callbackMessageId,
        });
      if (command === '/channels' || callback === 'channels')
        return this.channelAccess?.list(chatId, workspace.workspaceId);
      if (update.message) {
        const promoResult = await this.promoFlow?.input(
          workflowScope,
          update.message,
        );
        if (promoResult) return promoResult;
        const workspaceResult = await this.workspaceFlow?.input(
          workflowScope,
          update.message,
        );
        if (workspaceResult) return workspaceResult;
        const postImportResult = await this.postImport?.input(
          workflowScope,
          update.message,
        );
        if (postImportResult) return postImportResult;
        const postResult = await this.postFlow?.input(
          workflowScope,
          update.message,
        );
        if (postResult) return postResult;
        const adSaleResult = await this.adSaleFlow?.input(
          workflowScope,
          update.message,
        );
        if (adSaleResult) return adSaleResult;
      }
      if (update.message?.text) {
        const financeResult = await this.finance.pendingInput({
          chatId,
          connectionId: connection.id,
          userId: connection.userId,
          workspaceId: workspace.workspaceId,
          text: update.message.text,
          inputMessageId: update.message.message_id,
        });
        if (financeResult) return financeResult;
      }
      return this.sendMenu(chatId, workspace.workspace);
    } catch (error) {
      this.logger.warn(
        `System bot action denied or failed: ${sanitizeOperationalError(error)}`,
      );
      return this.api.sendMessage(this.config.token, {
        chat_id: chatId,
        text: `${nxIcon('error')} This action is not available. Reconnect your account or select an accessible workspace.`,
      });
    }
  }

  async sendTaskNotification(input: { chatId: string; text: string }) {
    return this.sendSystemMessage({
      chatId: input.chatId,
      text: `${nxIcon('bell')} ${input.text}`,
    });
  }

  async sendSystemMessage(input: {
    chatId: string;
    text: string;
    parseMode?: string;
  }) {
    if (!this.config.token) return { status: 'NOT_CONFIGURED' as const };
    const message = await this.api.sendMessage(this.config.token, {
      chat_id: input.chatId,
      text: input.text,
      ...(input.parseMode ? { parse_mode: input.parseMode } : {}),
    });
    return {
      status: 'SENT' as const,
      ...(input.parseMode === 'HTML' && {
        customEmojiCount:
          message?.entities?.filter(({ type }) => type === 'custom_emoji')
            .length ?? 0,
      }),
    };
  }

  async completeConnection(input: {
    chatId: string;
    messageId: number | null;
    connectionId: string;
  }) {
    if (!this.config.token) return;
    if (input.messageId !== null) {
      try {
        await this.api.deleteMessage(this.config.token, {
          chat_id: input.chatId,
          message_id: input.messageId,
        });
      } catch (error) {
        this.logger.warn(
          `Could not remove the System Bot connection message: ${sanitizeOperationalError(error)}`,
        );
        try {
          await this.api.editMessageText(this.config.token, {
            chat_id: input.chatId,
            message_id: input.messageId,
            text: `${nxIcon('successful')} Telegram System is connected. Opening the menu below.`,
            reply_markup: { inline_keyboard: [] },
          });
        } catch (editError) {
          this.logger.warn(
            `Could not close the System Bot connection message: ${sanitizeOperationalError(editError)}`,
          );
        }
      }
    }
    await this.menu(input.chatId, input.connectionId);
  }

  private async start(
    telegramUserId: string,
    chatId: string,
    actor: TelegramSystemBotAction['actor'],
    command: string,
  ) {
    const connection = await this.connections
      .requireEnabledConnection(telegramUserId)
      .catch(() => null);
    if (connection) {
      if (command === '/start ad_sale' && this.adSaleFlow) {
        const workspace =
          await this.connections.requireCurrentWorkspace(connection);
        return this.adSaleFlow.begin(
          systemBotWorkflowScope(chatId, connection, workspace),
        );
      }
      if (command === '/start post' && this.postFlow) {
        const workspace =
          await this.connections.requireCurrentWorkspace(connection);
        return this.postFlow.begin(
          systemBotWorkflowScope(chatId, connection, workspace),
        );
      }
      const websitePostImportMatch =
        /^\/start post_import_([A-Za-z0-9_-]+)$/.exec(command);
      if (websitePostImportMatch && this.postImport) {
        const workspace =
          await this.connections.requireCurrentWorkspace(connection);
        return this.postImport.resume(
          systemBotWorkflowScope(chatId, connection, workspace),
          websitePostImportMatch[1],
        );
      }
      const workspaces =
        await this.connections.workspacesForConnection(connection);
      if (workspaces.length > 1)
        return this.workspaceMenu(chatId, connection, undefined, workspaces);
      if (workspaces[0]?.selected) return this.sendMenu(chatId, workspaces[0]);
      return this.menu(chatId, connection);
    }
    try {
      const link = await this.connections.createLink({
        telegramUserId,
        telegramChatId: chatId,
        username: actor?.username,
        firstName: actor?.first_name,
        lastName: actor?.last_name,
      });
      const message = await this.api.sendMessage(this.config.token!, {
        chat_id: chatId,
        text: `${nxIcon('link')} Connect Telegram System to continue. The secure link expires in 10 minutes.`,
        reply_markup: {
          inline_keyboard: [
            [{ text: `${nxIcon('link')} Connect Telegram System`, url: link.url }],
          ],
        },
      });
      await this.connections.storeLinkMessage(link.id, message.message_id);
      return message;
    } catch (error) {
      this.logger.warn(
        `System bot linking is unavailable: ${sanitizeOperationalError(error)}`,
      );
      return this.api.sendMessage(this.config.token!, {
        chat_id: chatId,
        text: `${nxIcon('error')} Telegram System connection is not available right now.`,
      });
    }
  }

  private async menu(
    chatId: string,
    connection: string | SystemBotAuthorizedConnection,
  ) {
    const workspace =
      await this.connections.requireCurrentWorkspace(connection);
    return this.sendMenu(chatId, workspace.workspace);
  }

  private sendMenu(
    chatId: string,
    workspace: Parameters<typeof systemBotMenuPayload>[0],
  ) {
    return this.api.sendMessage(this.config.token!, {
      chat_id: chatId,
      ...systemBotMenuPayload(workspace),
    });
  }

  private sendTyping(chatId: string) {
    try {
      void this.api
        .sendChatAction(this.config.token!, chatId, 'typing')
        .catch(() => undefined);
    } catch {
      // Telegram feedback is cosmetic; synchronous client failures are safe.
    }
  }

  private async help(chatId: string) {
    return this.api.sendMessage(this.config.token!, {
      chat_id: chatId,
      text: SYSTEM_BOT_HELP_TEXT,
    });
  }

  private async workspaceMenu(
    chatId: string,
    connection: string | SystemBotAuthorizedConnection,
    messageId?: number,
    resolvedWorkspaces?: Awaited<
      ReturnType<TelegramSystemBotConnectionsService['workspacesForConnection']>
    >,
  ) {
    const workspaces =
      resolvedWorkspaces ??
      (await this.connections.workspacesForConnection(connection));
    const payload = {
      chat_id: chatId,
      text: [
        `${nxIcon('settings')} <b>Settings</b>`,
        typeof connection !== 'string' && connection.user
          ? `Nexeloq account: <b>${escapeTelegramHtml(connection.user.name)}</b> (${escapeTelegramHtml(connection.user.email)})`
          : 'This bot is linked to your Nexeloq account.',
        'Choose the active workspace, create a new one, or edit the current workspace.',
      ].join('\n\n'),
      parse_mode: 'HTML' as const,
      reply_markup: {
        inline_keyboard: [
          ...compactSystemBotInlineKeyboard(
            workspaces.map((workspace) => {
              const customEmojiId =
                workspace.avatarPresentation?.type === 'unicode'
                  ? workspace.avatarPresentation.telegramCustomEmojiId
                  : null;
              return {
                text: `${customEmojiId ? '' : `${systemBotEmoji(workspace.avatarPresentation, nxIcon('workspace'))} `}${workspace.name}${workspace.selected ? ' ✓' : ''}`,
                callback_data: `workspace:${workspace.id}`,
                ...(customEmojiId
                  ? { icon_custom_emoji_id: customEmojiId }
                  : {}),
              };
            }),
          ),
          [
            { text: `${nxIcon('add')} Add workspace`, callback_data: 'workspace:new' },
            { text: `${nxIcon('edit')} Edit current`, callback_data: 'workspace:edit' },
          ],
        ],
      },
    };
    const settingsCard = messageId
      ? await this.api.editMessageText(this.config.token!, {
          ...payload,
          message_id: messageId,
        })
      : await this.api.sendMessage(this.config.token!, payload);
    const selectedWorkspace = workspaces.find(
      (workspace) => workspace.selected,
    );
    // Inline workspace controls cannot carry a ReplyKeyboardMarkup. Restore
    // the root keyboard in a follow-up message so /start and Settings do not
    // leave the Telegram client with only its collapsed menu icon.
    if (selectedWorkspace) return this.sendMenu(chatId, selectedWorkspace);
    return settingsCard;
  }

  private async sync(chatId: string, userId: string, workspaceId: string) {
    const result = await this.domain.syncAll(workspaceId, userId);
    const failures = result.failures
      .slice(0, 3)
      .map((failure) => `${failure.channelTitle}: ${failure.reason}`);
    return this.api.sendMessage(this.config.token!, {
      chat_id: chatId,
      text: [
        `${nxIcon('successful')} Sync completed`,
        `${nxIcon('workspace')} Workspace: ${result.workspaceName}`,
        `${nxIcon('channel')} Channels: ${result.total}`,
        `${nxIcon('successful')} Successful: ${result.successful}`,
        `${nxIcon('failed')} Failed: ${result.failed}`,
        result.skipped ? `${nxIcon('skip')} Skipped: ${result.skipped}` : null,
        `${nxIcon('timer')} Duration: ${Math.max(1, Math.round(result.durationMs / 1000))}s`,
        ...failures.map((failure) => `${nxIcon('error')} ${failure}`),
      ]
        .filter(Boolean)
        .join('\n'),
    });
  }

  private async syncChannel(
    chatId: string,
    userId: string,
    workspaceId: string,
    telegramUserId: string,
    channelId: string,
  ) {
    const startedAt = Date.now();
    const result = await this.domain.syncChannel(
      userId,
      workspaceId,
      telegramUserId,
      channelId,
    );
    return this.api.sendMessage(this.config.token!, {
      chat_id: chatId,
      text: `${result.status === 'success' ? nxIcon('successful') : nxIcon('error')} Sync ${result.status === 'success' ? 'completed' : 'finished'}\n${nxIcon('timer')} Duration: ${Math.max(1, Math.round((Date.now() - startedAt) / 1000))}s`,
    });
  }

  private async stats(
    chatId: string,
    workspaceId: string,
    workspaceName: string,
  ) {
    const summary = await this.domain.stats(workspaceId);
    return sendTelegramCustomEmojiHtml(
      renderSystemBotStats(workspaceName, summary),
      (text) =>
        this.api.sendMessage(this.config.token!, {
          chat_id: chatId,
          text,
          parse_mode: 'HTML',
        }),
    );
  }
}

function escapeTelegramHtml(value: string) {
  return value.replace(
    /[&<>]/g,
    (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[character]!,
  );
}
