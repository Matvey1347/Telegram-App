/* eslint-disable @typescript-eslint/no-unsafe-assignment -- focused Nest adapter doubles */
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Server } from 'node:http';
import request from 'supertest';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { TelegramBotApiError } from '@api/telegram/shared/bot/telegram-bot-api.types';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramBotInviteCreatorService } from './telegram-bot-invite-creator.service';
import { TelegramChannelInviteLinkRegistrationController } from './telegram-channel-invite-link-registration.controller';
import { TelegramInviteLinkMaintenanceService } from './telegram-invite-link-maintenance.service';
import { TelegramInviteLinkRegistrationService } from './telegram-invite-link-registration.service';

describe('bot invite creation HTTP response', () => {
  let app: INestApplication<Server>;
  const api = {
    getMe: jest.fn(),
    getChatMember: jest.fn(),
    createChatInviteLink: jest.fn(),
  };
  const persistence = { persistInviteLinkFromRemote: jest.fn() };
  const access = {
    normalizeBotPermissions: jest.fn(),
    upsertAccessIfChanged: jest.fn(),
    sourcesForChannel: jest.fn(),
    scoreSource: jest.fn(),
  };
  beforeAll(async () => {
    const bot = new TelegramBotInviteCreatorService(
      api as never,
      { productionToken: 'test-token' } as never,
      access as never,
    );
    const registration = new TelegramInviteLinkRegistrationService(
      {
        telegramChannel: {
          findFirst: () =>
            Promise.resolve({
              id: 'c',
              telegramChatId: '1234567890',
              username: null,
            }),
        },
      } as never,
      { resolveWorkspaceIdForUser: () => Promise.resolve('w') } as never,
      {} as never,
      {} as never,
      {} as never,
      { buildInviteAttributionMaps: () => Promise.resolve({}) } as never,
      persistence as never,
      access as never,
      bot,
    );
    const module = await Test.createTestingModule({
      controllers: [TelegramChannelInviteLinkRegistrationController],
      providers: [
        {
          provide: TelegramInviteLinkRegistrationService,
          useValue: registration,
        },
        { provide: TelegramInviteLinkMaintenanceService, useValue: {} },
        {
          provide: WorkspaceAuthorizationService,
          useValue: { requireAny: jest.fn() },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          context.switchToHttp().getRequest<{ user: unknown }>().user = {
            sub: 'u',
          };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    await app.init();
  });
  beforeEach(() => {
    jest.resetAllMocks();
    api.getMe.mockResolvedValue({ id: 8 });
    api.getChatMember.mockResolvedValue({
      status: 'administrator',
      can_invite_users: true,
    });
    access.normalizeBotPermissions.mockReturnValue({
      role: 'ADMIN',
      permissions: {},
    });
    access.sourcesForChannel.mockResolvedValue([]);
    api.createChatInviteLink.mockResolvedValue({
      invite_link: 'https://t.me/+known',
    });
    persistence.persistInviteLinkFromRemote.mockResolvedValue({
      upserted: { id: 'link' },
    });
  });
  afterAll(() => app.close());

  it('warns that a lost Telegram response may already have created a link', async () => {
    api.createChatInviteLink.mockRejectedValue(new Error('response lost'));
    const response = await request(app.getHttpServer())
      .post('/telegram-channels/c/invite-links/create')
      .send({ title: 'Link', mtprotoAccountId: 'system-bot-production' })
      .expect(409);
    expect(response.body).toMatchObject({
      code: 'INVITE_CREATION_UNKNOWN',
      message: expect.stringMatching(/may have been created/i),
    });
    expect(api.createChatInviteLink).toHaveBeenCalledTimes(1);
  });

  it('includes the known link when saving fails after Telegram created it', async () => {
    persistence.persistInviteLinkFromRemote.mockRejectedValue(
      new Error('database unavailable'),
    );
    const response = await request(app.getHttpServer())
      .post('/telegram-channels/c/invite-links/create')
      .send({ title: 'Link', mtprotoAccountId: 'system-bot-production' })
      .expect(409);
    expect(response.body).toMatchObject({
      code: 'INVITE_CREATION_UNKNOWN',
      details: { url: 'https://t.me/+known' },
    });
    expect(api.createChatInviteLink).toHaveBeenCalledTimes(1);
  });

  it('treats a definite Telegram rejection as an ordinary error', async () => {
    api.createChatInviteLink.mockRejectedValue(
      new TelegramBotApiError('Invalid parameters', 'PERMANENT', {
        explicitRejected: true,
        errorCode: 400,
      }),
    );
    const response = await request(app.getHttpServer())
      .post('/telegram-channels/c/invite-links/create')
      .send({ title: 'Link', mtprotoAccountId: 'system-bot-production' })
      .expect(400);
    expect(response.body).toMatchObject({ message: 'Invalid parameters' });
  });
});
