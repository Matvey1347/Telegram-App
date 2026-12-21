import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import supertest from 'supertest';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtStrategy } from './jwt.strategy';
import { LoginRateLimitService } from './login-rate-limit.service';
import { PasswordResetService } from './password-reset.service';
import { PasswordResetRateLimitService } from './password-reset-rate-limit.service';

describe('HTTP session', () => {
  let app: INestApplication<Server>;
  const secret = randomUUID();
  const accessToken = new JwtService({ secret }).sign({ sub: 'user' });
  const issue = () => ({ accessToken });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        JwtStrategy,
        {
          provide: ConfigService,
          useValue: new ConfigService({ JWT_SECRET: secret }),
        },
        {
          provide: PrismaService,
          useValue: { user: { findUnique: () => ({ authVersion: 0 }) } },
        },
        {
          provide: AuthService,
          useValue: {
            login: issue,
            register: issue,
            me: (id: string) => ({ id }),
            logout: () => ({ ok: true }),
          },
        },
        {
          provide: LoginRateLimitService,
          useValue: { consume: jest.fn(), reset: jest.fn() },
        },
        { provide: PasswordResetService, useValue: {} },
        { provide: PasswordResetRateLimitService, useValue: {} },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(() => app.close());

  it.each(['login', 'register'])(
    'protects the %s cookie and keeps the response token',
    async (route) => {
      const result = await supertest(app.getHttpServer())
        .post('/auth/' + route)
        .send({})
        .expect(201);
      const body = result.body as { accessToken: string };
      expect(body.accessToken === accessToken).toBe(true);
      const header = result.get('Set-Cookie')?.[0] ?? '';
      expect(header.startsWith('session=' + accessToken + ';')).toBe(true);
      const flags = header.split('; ').slice(1);
      expect(flags).toEqual(
        expect.arrayContaining([
          'HttpOnly',
          'Secure',
          'Path=/',
          'SameSite=Lax',
          'Max-Age=604800',
        ]),
      );
    },
  );

  const cookie = 'other=value; session=' + accessToken;

  it('authenticates reads by cookie and never falls back from an invalid Bearer', async () => {
    const http = supertest(app.getHttpServer());
    await http
      .get('/auth/me')
      .set('Cookie', cookie)
      .expect(200, { id: 'user' });
    await http
      .get('/auth/me')
      .set('Cookie', cookie)
      .set('Authorization', 'Bearer invalid')
      .expect(401);
  });

  it.each([
    {},
    { Origin: 'null' },
    { Origin: 'https://foreign.test', Referer: 'http://localhost:3000/home' },
    { Referer: 'http://localhost:3000.foreign.test/home' },
  ])(
    'rejects cookie mutations without a trusted source (%j)',
    async (headers) => {
      await supertest(app.getHttpServer())
        .post('/auth/logout')
        .set('Cookie', cookie)
        .set(headers)
        .expect(403);
    },
  );

  it('accepts a trusted Referer and gives Bearer priority without Origin', async () => {
    const http = supertest(app.getHttpServer());
    await http
      .post('/auth/logout')
      .set('Cookie', cookie)
      .set('Referer', 'http://localhost:3000/home')
      .expect(201);
    await http
      .post('/auth/logout')
      .set('Cookie', 'session=invalid')
      .set('Authorization', 'Bearer ' + accessToken)
      .expect(201);
  });

  it('clears the session on trusted logout', async () => {
    const result = await supertest(app.getHttpServer())
      .post('/auth/logout')
      .set('Cookie', cookie)
      .set('Origin', 'http://localhost:3000')
      .expect(201);
    const header = result.get('Set-Cookie')?.[0] ?? '';
    expect(header.startsWith('session=;')).toBe(true);
    expect(header.split('; ').slice(1)).toEqual(
      expect.arrayContaining([
        'Path=/',
        'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
      ]),
    );
  });
});
