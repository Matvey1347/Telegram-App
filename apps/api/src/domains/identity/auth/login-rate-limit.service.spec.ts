import { HttpException } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { LoginAttemptHit, LoginAttemptStore } from './login-attempt.store';
import {
  LOGIN_ACCOUNT_LIMIT,
  LOGIN_WINDOW_MS,
  LoginRateLimitService,
  LoginThrottledException,
} from './login-rate-limit.service';

class MemoryStore extends LoginAttemptStore {
  rows = new Map<string, LoginAttemptHit>();
  async hit(key: string, windowMs: number) {
    const now = Date.now();
    const row = this.rows.get(key);
    const next =
      !row || row.resetAt.getTime() <= now
        ? { count: 1, resetAt: new Date(now + windowMs) }
        : { count: row.count + 1, resetAt: row.resetAt };
    this.rows.set(key, next);
    return next;
  }
  async clear(key: string) {
    this.rows.delete(key);
  }
}

describe('LoginRateLimitService', () => {
  let service: LoginRateLimitService;

  beforeEach(() => {
    jest.useFakeTimers();
    service = new LoginRateLimitService(new MemoryStore());
  });
  afterEach(() => jest.useRealTimers());

  const burn = async (ip: string, email: string, n: number) => {
    for (let i = 0; i < n; i += 1) await service.consume(ip, email);
  };

  it('allows the limit and rejects the next attempt with 429 and Retry-After', async () => {
    await burn('1.1.1.1', 'a@x.test', LOGIN_ACCOUNT_LIMIT);
    const failure = service.consume('1.1.1.1', 'A@x.test ');
    await expect(failure).rejects.toBeInstanceOf(LoginThrottledException);
    await expect(failure).rejects.toMatchObject({
      status: 429,
      retryAfterSeconds: expect.any(Number),
    });
  });

  it('keeps accounts and IPs independent', async () => {
    await burn('1.1.1.1', 'a@x.test', LOGIN_ACCOUNT_LIMIT);
    await expect(service.consume('2.2.2.2', 'a@x.test')).rejects.toBeInstanceOf(
      HttpException,
    );
    await expect(
      service.consume('1.1.1.1', 'b@x.test'),
    ).resolves.toBeUndefined();
  });

  it('opens a fresh window after expiry', async () => {
    await burn('1.1.1.1', 'a@x.test', LOGIN_ACCOUNT_LIMIT);
    jest.advanceTimersByTime(LOGIN_WINDOW_MS + 1);
    await expect(
      service.consume('1.1.1.1', 'a@x.test'),
    ).resolves.toBeUndefined();
  });

  it('forgets account failures after a successful sign-in', async () => {
    await burn('1.1.1.1', 'a@x.test', LOGIN_ACCOUNT_LIMIT);
    await service.reset('a@x.test');
    await expect(
      service.consume('1.1.1.1', 'a@x.test'),
    ).resolves.toBeUndefined();
  });
});

describe('AuthController.login', () => {
  const build = (consume: jest.Mock) => {
    const authService = {
      login: jest.fn().mockResolvedValue({ accessToken: 't' }),
    };
    const limiter = { consume, reset: jest.fn() };
    const controller = new AuthController(
      authService as never,
      {} as never,
      {} as never,
      limiter as never,
    );
    return { controller, authService, limiter };
  };
  const dto = { email: 'a@x.test', password: 'pw' } as never;

  it('limits by request.ip, never the forgeable X-Forwarded-For header', async () => {
    const { controller, limiter } = build(jest.fn());
    const req = { ip: '9.9.9.9', headers: { 'x-forwarded-for': '6.6.6.6' } };
    await controller.login(
      dto,
      req as never,
      { setHeader: jest.fn(), cookie: jest.fn() } as never,
    );
    expect(limiter.consume).toHaveBeenCalledWith('9.9.9.9', 'a@x.test');
    expect(limiter.reset).toHaveBeenCalledWith('a@x.test');
  });

  it('answers 429 with Retry-After before the password is checked', async () => {
    const { controller, authService } = build(
      jest.fn().mockRejectedValue(new LoginThrottledException(42)),
    );
    const res = { setHeader: jest.fn() };
    await expect(
      controller.login(dto, { ip: '9.9.9.9' } as never, res as never),
    ).rejects.toMatchObject({ status: 429 });
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '42');
    expect(authService.login).not.toHaveBeenCalled();
  });
});
