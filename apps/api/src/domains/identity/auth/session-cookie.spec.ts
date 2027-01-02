import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { Controller, Post, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import supertest from 'supertest';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtStrategy } from './jwt.strategy';
import { LoginRateLimitService } from './login-rate-limit.service';
import { PasswordResetService } from './password-reset.service';
import { PasswordResetRateLimitService } from './password-reset-rate-limit.service';

// A test-only endpoint that permits Passport's anonymous result.
class OptionalGuard extends JwtAuthGuard {
  handleRequest<T>(error: Error | null, user: T) {
    if (error) throw error;
    return user;
  }
}

@Controller()
class OptionalController {
  @Post('optional')
  @UseGuards(OptionalGuard)
  visit(@Req() request: { user?: unknown }) {
    return { anonymous: !request.user };
  }
}

describe('HTTP session', () => {
  let app: INestApplication<Server>;
  const secret = randomUUID();
  const accessToken = new JwtService({ secret }).sign({ sub: 'user' });
  const issue = () => ({ accessToken });

  async function createApp(prisma: unknown, service: unknown) {
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthController, OptionalController],
      providers: [
        JwtStrategy,
        {
          provide: ConfigService,
          useValue: new ConfigService({ JWT_SECRET: secret }),
        },
        {
          provide: PrismaService,
          useValue: prisma,
        },
        {
          provide: AuthService,
          useValue: service,
        },
        {
          provide: LoginRateLimitService,
          useValue: { consume: jest.fn(), reset: jest.fn() },
        },
        { provide: PasswordResetService, useValue: {} },
        { provide: PasswordResetRateLimitService, useValue: {} },
      ],
    }).compile();
    return moduleRef.createNestApplication<INestApplication<Server>>().init();
  }

  beforeAll(async () => {
    app = await createApp(
      { user: { findUnique: () => ({ authVersion: 0 }) } },
      {
        login: issue,
        register: issue,
        me: (id: string) => ({ id }),
        logout: () => ({ ok: true }),
      },
    );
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

  describe('embedded Telegram Web window', () => {
    const sessionCookie = async (headers: Record<string, string>) => {
      const result = await supertest(app.getHttpServer())
        .post('/auth/login')
        .set(headers)
        .send({})
        .expect(201);
      const cookies = result.get('Set-Cookie') ?? [];
      expect(cookies).toHaveLength(1);
      return cookies[0].split('; ').slice(1);
    };

    it('issues a partitioned cross-site cookie to our own page', async () => {
      const flags = await sessionCookie({
        Origin: 'http://localhost:3000',
        'X-Embedded-Session': '1',
      });
      expect(flags).toEqual(
        expect.arrayContaining([
          'HttpOnly',
          'Secure',
          'Partitioned',
          'SameSite=None',
          'Path=/',
          'Max-Age=604800',
        ]),
      );
    });

    it.each([
      { Origin: 'http://localhost:3000' },
      { 'X-Embedded-Session': '1' },
      { Origin: 'https://foreign.test', 'X-Embedded-Session': '1' },
      { Origin: 'https://web.telegram.org', 'X-Embedded-Session': '1' },
    ] as Record<string, string>[])(
      'keeps the strict cookie for %j',
      async (headers) => {
        const flags = await sessionCookie(headers);
        expect(flags).toContain('SameSite=Lax');
        expect(flags).not.toContain('Partitioned');
      },
    );

    it('rejects a cookie mutation sent by the framing site itself', async () => {
      await supertest(app.getHttpServer())
        .post('/auth/logout')
        .set('Cookie', 'session=' + accessToken)
        .set('Origin', 'https://web.telegram.org')
        .expect(403);
    });
  });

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
    const cleared = result.get('Set-Cookie') ?? [];
    expect(cleared).toHaveLength(2);
    for (const header of cleared) {
      expect(header.startsWith('session=;')).toBe(true);
      expect(header.split('; ').slice(1)).toEqual(
        expect.arrayContaining([
          'Path=/',
          'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
        ]),
      );
    }
    // The browser removes a partitioned cookie only by a matching partitioned one.
    expect(cleared.map((header) => header.includes('Partitioned'))).toEqual([
      false,
      true,
    ]);
  });

  it('lets Passport reject expired cookies before enforcing CSRF', async () => {
    const expired = new JwtService({ secret }).sign(
      { sub: 'user' },
      { expiresIn: -1 },
    );
    await supertest(app.getHttpServer())
      .post('/optional')
      .set('Cookie', 'session=' + expired)
      .set('Origin', 'https://foreign.test')
      .expect(201, { anonymous: true });
    await supertest(app.getHttpServer())
      .post('/auth/logout')
      .set('Cookie', 'session=' + expired)
      .set('Origin', 'https://foreign.test')
      .expect(401);
  });

  const connectionString = process.env.SESSION_TEST_DATABASE_URL;
  const integration = connectionString ? it : it.skip;
  integration(
    'rejects replay after cookie logout increments authVersion in PostgreSQL',
    async () => {
      const url = new URL(connectionString!);
      if (
        !['localhost', '127.0.0.1'].includes(url.hostname) ||
        url.port !== '5433'
      ) {
        throw new Error('Use local test PostgreSQL on port 5433');
      }
      const prisma = testPrismaClient({
        adapter: new PrismaPg({ connectionString }),
      });
      const jwt = new JwtService({ secret });
      const server = await createApp(
        prisma,
        new AuthService(prisma as never, jwt, {} as never),
      );
      const id = randomUUID();
      try {
        await prisma.user.create({
          data: {
            id,
            email: id + '@example.test',
            name: 'R372',
            passwordHash: 'unused',
          },
        });
        const signed = 'session=' + jwt.sign({ sub: id, ver: 0 });
        const http = supertest(server.getHttpServer());
        await http
          .post('/auth/logout')
          .set('Cookie', signed)
          .set('Origin', 'http://localhost:3000')
          .expect(201);
        expect(
          (await prisma.user.findUniqueOrThrow({ where: { id } })).authVersion,
        ).toBe(1);
        await http.get('/auth/me').set('Cookie', signed).expect(401);
      } finally {
        await prisma.user.deleteMany({
          where: { id, email: id + '@example.test' },
        });
        expect(await prisma.user.count({ where: { id } })).toBe(0);
        await server.close();
        await prisma.$disconnect();
      }
    },
  );
});
