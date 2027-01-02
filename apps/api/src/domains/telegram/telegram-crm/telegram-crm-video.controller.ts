import {
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { TokenEncryptionService } from '../../../common/security/token-encryption.service';
import { crmChatRollout } from '../../../config/deployment-config';
import { isEmbeddedSession } from '../../identity/auth/session-cookie';
import { TelegramCrmChatAccess } from './telegram-crm-chat-access.service';
import { TelegramCrmChatOperations } from './telegram-crm-chat-operations.service';
import { crmVideoRange } from './telegram-crm-video-range';

const cookie = 'crm_video';
const lifetimeMs = 30 * 60 * 1000;
type VideoGrant = {
  purpose: 'crm-video';
  userId: string;
  workspaceId: string;
  conversationId: string;
  messageId: string;
  expires: number;
};

@Controller(
  'telegram-crm/conversations/:conversationId/messages/:messageId/video',
)
export class TelegramCrmVideoController {
  constructor(
    private readonly access: TelegramCrmChatAccess,
    private readonly operations: TelegramCrmChatOperations,
    private readonly encryption: TokenEncryptionService,
  ) {}

  @Post('ticket')
  @UseGuards(JwtAuthGuard)
  async ticket(
    @CurrentUser() user: JwtUser,
    @Param('conversationId') conversationId: string,
    @Param('messageId') messageId: string,
    @Req() request: Request,
    @Res() response: Response,
  ) {
    const embedded = isEmbeddedSession(request);
    if (request.headers['x-embedded-session'] === '1' && !embedded)
      throw new ForbiddenException('Untrusted request origin');
    if (!crmChatRollout().media)
      throw new ForbiddenException('CHAT_MEDIA_DISABLED');
    const { row } = await this.access.conversation(
      user.sub,
      conversationId,
      false,
    );
    const message = await this.operations.source(
      row.workspaceId,
      conversationId,
      messageId,
    );
    if (message.deletedAt)
      throw new NotFoundException('CHAT_MEDIA_UNAVAILABLE');
    const grant: VideoGrant = {
      purpose: 'crm-video',
      userId: user.sub,
      workspaceId: row.workspaceId,
      conversationId,
      messageId,
      expires: Date.now() + lifetimeMs,
    };
    const encrypted = this.encryption.encrypt(JSON.stringify(grant));
    const value = Buffer.from(JSON.stringify(encrypted)).toString('base64url');
    response.cookie(cookie, value, {
      httpOnly: true,
      secure: embedded || request.secure,
      sameSite: embedded ? 'none' : 'lax',
      ...(embedded ? { partitioned: true } : {}),
      path: request.path.replace(/\/ticket\/?$/, '/stream'),
      maxAge: lifetimeMs,
    });
    response.setHeader('Cache-Control', 'private, no-store');
    response.status(204).end();
  }

  @Get('stream')
  async stream(
    @Param('conversationId') conversationId: string,
    @Param('messageId') messageId: string,
    @Req() request: Request,
    @Res() response: Response,
  ) {
    if (!crmChatRollout().media)
      throw new ForbiddenException('CHAT_MEDIA_DISABLED');
    const grant = this.readGrant(request.headers.cookie);
    if (
      grant.conversationId !== conversationId ||
      grant.messageId !== messageId
    )
      throw new UnauthorizedException('CHAT_VIDEO_TICKET_REQUIRED');
    // Native video cannot send the app's workspace header. Use the verified scope
    // from the ticket and run the normal membership and ownership checks again.
    request.headers['x-workspace-id'] = grant.workspaceId;
    const abort = new AbortController();
    const stop = () => abort.abort();
    response.once('close', stop);
    try {
      await this.access.withHandle(
        grant.userId,
        conversationId,
        false,
        false,
        async (handle, row, peer) => {
          if (row.workspaceId !== grant.workspaceId)
            throw new ForbiddenException('CHAT_VIDEO_WORKSPACE_CHANGED');
          const message = await this.operations.source(
            row.workspaceId,
            conversationId,
            messageId,
          );
          if (message.deletedAt || !handle.chatActions?.streamVideo)
            throw new NotFoundException('CHAT_MEDIA_UNAVAILABLE');
          await handle.chatActions.streamVideo(
            {
              ...peer,
              telegramMessageId: message.telegramMessageIdNumeric!,
              signal: abort.signal,
            },
            async (media) => {
              const rangeHeader = request.headers.range;
              const range = crmVideoRange(rangeHeader, media.size);
              response.setHeader('Cache-Control', 'private, no-store');
              response.setHeader('Accept-Ranges', 'bytes');
              if (!range) {
                response.setHeader('Content-Range', `bytes */${media.size}`);
                response.status(416).end();
                return;
              }
              if (rangeHeader) {
                response.status(206);
                response.setHeader(
                  'Content-Range',
                  `bytes ${range.start}-${range.end}/${media.size}`,
                );
              }
              response.setHeader('Content-Type', media.mimeType);
              response.setHeader('X-Content-Type-Options', 'nosniff');
              response.setHeader('Content-Length', range.end - range.start + 1);
              const disposition =
                request.query.download === '1' ? 'attachment' : 'inline';
              const filename = encodeURIComponent(media.fileName).replace(
                /['()*]/g,
                (character) => `%${character.charCodeAt(0).toString(16)}`,
              );
              response.setHeader(
                'Content-Disposition',
                `${disposition}; filename*=UTF-8''${filename}`,
              );
              if (request.method === 'HEAD') {
                response.end();
                return;
              }
              await pipeline(
                Readable.from(media.read(range.start, range.end)),
                response,
                { signal: abort.signal },
              );
            },
          );
        },
      );
    } catch (error) {
      if (!abort.signal.aborted && !response.destroyed) throw error;
    } finally {
      response.off('close', stop);
    }
  }

  private readGrant(rawCookie?: string): VideoGrant {
    try {
      const candidate = rawCookie
        ?.split(';')
        .map((item) => item.trim())
        .find((item) => item.startsWith(`${cookie}=`))
        ?.slice(cookie.length + 1);
      if (candidate && /^[a-z0-9_-]{1,2048}$/i.test(candidate)) {
        const grant = JSON.parse(
          this.encryption.decrypt(
            JSON.parse(Buffer.from(candidate, 'base64url').toString('utf8')),
          ),
        ) as VideoGrant;
        if (
          grant.purpose === 'crm-video' &&
          Number.isFinite(grant.expires) &&
          grant.expires > Date.now()
        )
          return grant;
      }
    } catch {
      // Invalid and expired capabilities receive the same response.
    }
    throw new UnauthorizedException('CHAT_VIDEO_TICKET_REQUIRED');
  }
}
