import { nexeloqIconFallback as nxIcon } from '@telegram-system/shared';
import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma, TelegramSystemBotWorkflowKind } from '@prisma/client';
import {
  normalizeReplacementLink,
  replaceAllLinksInPost,
} from '@telegram-system/shared';
import { TelegramBotApiClient } from '@api/telegram/shared/bot/telegram-bot-api.client';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramSystemBotConfigService } from './telegram-system-bot-config.service';
import { TelegramSystemBotWorkflowStore } from './telegram-system-bot-workflow.store';
import { TelegramSystemBotPostContentService } from './telegram-system-bot-post-content.service';
import { sendTelegramSystemBotPostPreview } from './telegram-system-bot-post-preview.sender';
import { TelegramManagedPostPresentationService } from '../telegram-channels/telegram-managed-post-presentation.service';
import { mergeTelegramSystemBotAlbumContent } from './telegram-system-bot-post-flow.helpers';
import type { TelegramSystemBotIncomingMessage } from './telegram-system-bot-forwarded-content.parser';
import type {
  TelegramSystemBotCapturedPostContent,
  TelegramSystemBotPostFlowScope,
  TelegramSystemBotPostWorkflow,
} from './telegram-system-bot-post-flow.types';

type Payload = {
  isClient?: boolean;
  content?: TelegramSystemBotCapturedPostContent;
  count?: number;
};
const json = (value: Payload) =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

@Injectable()
export class TelegramSystemBotPromoFlowService {
  constructor(
    private readonly config: TelegramSystemBotConfigService,
    private readonly api: TelegramBotApiClient,
    private readonly workflows: TelegramSystemBotWorkflowStore,
    private readonly content: TelegramSystemBotPostContentService,
    private readonly prisma: PrismaService,
    private readonly presentation: TelegramManagedPostPresentationService,
  ) {}

  isCallback(value: string) {
    return value.startsWith('sbpr:');
  }

  async begin(scope: TelegramSystemBotPostFlowScope) {
    const existing = await this.workflows.activeWithoutPostImport(
      scope,
      TelegramSystemBotWorkflowKind.PROMO,
    );
    if (existing) return this.render(scope, existing);
    return this.render(
      scope,
      await this.workflows.create({
        ...scope,
        kind: TelegramSystemBotWorkflowKind.PROMO,
        step: 'TYPE',
        payload: {},
        expiresAt: new Date(Date.now() + 30 * 60_000),
      }),
    );
  }

  async input(
    scope: TelegramSystemBotPostFlowScope,
    message: TelegramSystemBotIncomingMessage,
  ) {
    const workflow = await this.workflows.active(
      scope,
      TelegramSystemBotWorkflowKind.PROMO,
    );
    if (!workflow) return null;
    const payload = workflow.payload as Payload;
    if (workflow.step === 'LINK') {
      const link = normalizeReplacementLink(message.text ?? '');
      if (!link || !payload.content)
        return this.send(scope, 'Send a valid http(s) link.');
      const replaced = replaceAllLinksInPost(payload.content, link);
      const next = await this.move(scope, workflow, 'REVIEW', {
        ...payload,
        content: replaced.post,
        count: replaced.replacedCount,
      });
      await sendTelegramSystemBotPostPreview({
        api: this.api,
        token: this.config.token!,
        scope,
        draft: replaced.post,
        storage: this.config.storage,
        presentation: this.presentation,
      }).catch(() => undefined);
      return this.render(scope, next);
    }
    if (
      workflow.step === 'CONTENT' ||
      (workflow.step === 'ALBUM' &&
        message.media_group_id &&
        message.media_group_id === payload.content?.mediaGroupId)
    ) {
      const captured = await this.content.capture(message);
      if (!captured.ok)
        return this.send(
          scope,
          'Could not import this post. Forward text, photo, video or GIF.',
        );
      let current = workflow;
      for (let attempt = 0; attempt < 3; attempt++) {
        const currentPayload = current.payload as Payload;
        const previous = currentPayload.content;
        if (
          current.step !== 'CONTENT' &&
          !(
            current.step === 'ALBUM' &&
            previous?.mediaGroupId &&
            previous.mediaGroupId === captured.content.mediaGroupId
          )
        )
          return this.render(scope, current);
        const content =
          previous &&
          previous.mediaGroupId === captured.content.mediaGroupId &&
          previous.mediaGroupId
            ? mergeTelegramSystemBotAlbumContent(previous, captured.content)
            : captured.content;
        try {
          return this.render(
            scope,
            await this.move(
              scope,
              current,
              content.mediaGroupId ? 'ALBUM' : 'REVIEW',
              {
                ...currentPayload,
                content,
              },
            ),
          );
        } catch (error) {
          if (!(error instanceof ConflictException) || attempt === 2)
            throw error;
          current = await this.workflows.get(scope, current.id);
        }
      }
    }
    return this.render(scope, workflow);
  }

  async callback(scope: TelegramSystemBotPostFlowScope, callback: string) {
    const match =
      /^sbpr:([^:]+):(\d+):(own|client|replace|save|finish|cancel)$/.exec(
        callback,
      );
    if (!match) return null;
    const workflow = await this.workflows.get(scope, match[1]);
    if (workflow.kind !== TelegramSystemBotWorkflowKind.PROMO) return null;
    if (workflow.status !== 'ACTIVE' || workflow.version !== Number(match[2]))
      return this.send(
        scope,
        workflow.status === 'COMPLETED'
          ? `${nxIcon('successful')} Promo saved.`
          : 'This action is no longer available.',
      );
    const payload = workflow.payload as Payload;
    if (match[3] === 'cancel') {
      await this.workflows.cancel({
        ...scope,
        id: workflow.id,
        expectedVersion: workflow.version,
      });
      return this.send(scope, 'Promo creation cancelled.');
    }
    if (
      workflow.step === 'TYPE' &&
      (match[3] === 'own' || match[3] === 'client')
    )
      return this.render(
        scope,
        await this.move(scope, workflow, 'CONTENT', {
          isClient: match[3] === 'client',
        }),
      );
    if (workflow.step === 'REVIEW' && match[3] === 'replace')
      return this.render(
        scope,
        await this.move(scope, workflow, 'LINK', payload),
      );
    if (workflow.step === 'ALBUM' && match[3] === 'finish')
      return this.render(
        scope,
        await this.move(scope, workflow, 'REVIEW', payload),
      );
    if (workflow.step === 'REVIEW' && match[3] === 'save' && payload.content) {
      const content = payload.content;
      const saved = await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.telegramSystemBotWorkflow.updateMany({
          where: {
            id: workflow.id,
            connectionId: scope.connectionId,
            workspaceId: scope.workspaceId,
            status: 'ACTIVE',
            version: workflow.version,
            expiresAt: { gt: new Date() },
          },
          data: {
            status: 'COMPLETED',
            completedAt: new Date(),
            version: { increment: 1 },
          },
        });
        if (!claimed.count) return false;
        const member = await tx.workspaceMember.findFirstOrThrow({
          where: { userId: scope.userId, workspaceId: scope.workspaceId },
          select: { id: true },
        });
        await tx.promo.create({
          data: {
            id: workflow.id,
            workspaceId: scope.workspaceId,
            createdByUserId: scope.userId,
            assignedMemberId: member.id,
            title:
              (
                content.sourceTitle ||
                content.plainText ||
                content.text ||
                'Promo'
              )
                .trim()
                .slice(0, 120) || 'Promo',
            text: content.text,
            plainText: content.plainText,
            formattedHtml: content.formattedHtml,
            previewText:
              (content.plainText || content.text).trim().slice(0, 360) || null,
            previewImageUrl: content.imageUrls[0] ?? null,
            imageUrls: content.imageUrls,
            mediaItems: (content.mediaItems ?? []) as Prisma.InputJsonValue,
            buttonRows: content.buttonRows as Prisma.InputJsonValue,
            isClient: payload.isClient ?? false,
          },
        });
        return true;
      });
      if (saved) return this.send(scope, `${nxIcon('successful')} Promo saved.`);
      const latest = await this.workflows.get(scope, workflow.id);
      return this.send(
        scope,
        latest.status === 'COMPLETED'
          ? `${nxIcon('successful')} Promo saved.`
          : 'This action is no longer available.',
      );
    }
    return this.render(scope, workflow);
  }

  private move(
    scope: TelegramSystemBotPostFlowScope,
    workflow: TelegramSystemBotPostWorkflow,
    step: string,
    payload: Payload,
  ) {
    return this.workflows.transition({
      ...scope,
      id: workflow.id,
      expectedVersion: workflow.version,
      step,
      payload: json(payload),
    });
  }

  private send(scope: TelegramSystemBotPostFlowScope, text: string) {
    return this.api.sendMessage(this.config.token!, {
      chat_id: scope.chatId,
      text,
    });
  }

  private render(
    scope: TelegramSystemBotPostFlowScope,
    workflow: TelegramSystemBotPostWorkflow,
  ) {
    const payload = workflow.payload as Payload;
    const key = (action: string) =>
      `sbpr:${workflow.id}:${workflow.version}:${action}`;
    const buttons =
      workflow.step === 'TYPE'
        ? [
            [
              { text: 'Own promo', callback_data: key('own') },
              { text: 'Client', callback_data: key('client') },
            ],
          ]
        : workflow.step === 'ALBUM'
          ? [[{ text: `${nxIcon('successful')} Finish album`, callback_data: key('finish') }]]
          : workflow.step === 'REVIEW'
            ? [
                [
                  { text: `${nxIcon('link')} Replace link`, callback_data: key('replace') },
                  { text: `${nxIcon('successful')} Save`, callback_data: key('save') },
                ],
              ]
            : [];
    const text =
      workflow.step === 'TYPE'
        ? 'Choose a promo type.'
        : workflow.step === 'CONTENT'
          ? 'Forward a post for the promo.'
          : workflow.step === 'ALBUM'
            ? 'Wait until every album item arrives, then press Finish album.'
            : workflow.step === 'LINK'
              ? 'Send the new link.'
              : `${payload.count === undefined ? 'Post captured.' : `Replaced ${payload.count} links.`} Replace its links or save the promo.${payload.content?.mediaGroupId ? ' For an album, wait for all media before continuing.' : ''}`;
    return this.api.sendMessage(this.config.token!, {
      chat_id: scope.chatId,
      text,
      reply_markup: {
        inline_keyboard: [
          ...buttons,
          [{ text: 'Cancel', callback_data: key('cancel') }],
        ],
      },
    });
  }
}
