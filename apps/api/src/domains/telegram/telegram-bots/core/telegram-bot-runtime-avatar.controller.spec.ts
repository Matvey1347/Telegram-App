import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { WorkspaceService } from '../../../../common/workspace.service';
import { RequestContextService } from '../../../../common/request-context/request-context.service';
import { TokenEncryptionService } from '../../../../common/security/token-encryption.service';
import { PrismaService } from '../../../../prisma/prisma.service';
import { TelegramBotApiClient } from '@api/telegram/shared/bot/telegram-bot-api.client';
import { JwtStrategy } from '../../../identity/auth/jwt.strategy';
import { TelegramBotProfileService } from './telegram-bot-profile.service';
import { TelegramBotRuntimeAvatarController } from './telegram-bot-runtime-avatar.controller';

describe('runtime avatar HTTP access', () => {
  let app: INestApplication;
  const jwt = new JwtService({ secret: 'test-secret' });
  const image = Buffer.from('test avatar');
  const prisma = {
    user: { findUnique: jest.fn().mockResolvedValue({ authVersion: 0 }) },
    workspaceMember: {
      findFirst: jest.fn(
        ({ where }: { where: { userId: string; workspaceId?: string } }) => {
          const workspaceId = `workspace-${where.userId}`;
          return !where.workspaceId || where.workspaceId === workspaceId
            ? { workspaceId }
            : null;
        },
      ),
    },
    telegramBotRuntimeInstance: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ avatarImage: image, avatarMimeType: 'image/png' }),
      findFirst: jest.fn(
        ({ where }: { where: { id: string; workspaceId: string } }) =>
          where.id === 'runtime-b' && where.workspaceId === 'workspace-b'
            ? { avatarImage: image, avatarMimeType: 'image/png' }
            : null,
      ),
    },
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [TelegramBotRuntimeAvatarController],
      providers: [
        TelegramBotProfileService,
        JwtStrategy,
        WorkspaceService,
        { provide: PrismaService, useValue: prisma },
        { provide: TokenEncryptionService, useValue: {} },
        { provide: TelegramBotApiClient, useValue: {} },
        { provide: ConfigService, useValue: { get: () => 'test-secret' } },
        { provide: RequestContextService, useValue: { set: jest.fn() } },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(async () => {
    await app.close();
  });

  it('only serves an avatar to the authenticated workspace', async () => {
    await request(app.getHttpServer())
      .get('/telegram-bot-runtime-avatars/runtime-b')
      .expect(401);
    const tokenA = jwt.sign({ sub: 'a', email: 'a@example.test' });
    const tokenB = jwt.sign({ sub: 'b', email: 'b@example.test' });
    await request(app.getHttpServer())
      .get('/telegram-bot-runtime-avatars/runtime-b')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(404);
    await request(app.getHttpServer())
      .get('/telegram-bot-runtime-avatars/runtime-b')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Workspace-Id', 'workspace-b')
      .expect(403);
    const response = await request(app.getHttpServer())
      .get('/telegram-bot-runtime-avatars/runtime-b')
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(200)
      .expect('Content-Type', /image\/png/);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.body).toEqual(image);
  });
});
