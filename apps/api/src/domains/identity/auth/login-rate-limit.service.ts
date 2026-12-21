import { HttpStatus, Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { StructuredHttpException } from '../../../common/http/structured-http-error';
import { LoginAttemptStore } from './login-attempt.store';

export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_ACCOUNT_LIMIT = 10;
export const LOGIN_IP_LIMIT = 100;

export class LoginThrottledException extends StructuredHttpException {
  constructor(readonly retryAfterSeconds: number) {
    super(HttpStatus.TOO_MANY_REQUESTS, {
      code: 'AUTH_TOO_MANY_ATTEMPTS',
      message: 'Too many attempts. Please try again later.',
    });
  }
}

@Injectable()
export class LoginRateLimitService {
  constructor(private readonly store: LoginAttemptStore) {}

  /** Counts the attempt and throws 429 before any password hashing work. */
  async consume(ip: string | undefined, email: string) {
    await this.hit(`login:ip:${ip || 'unknown'}`, LOGIN_IP_LIMIT);
    await this.hit(
      `login:account:${this.accountDigest(email)}`,
      LOGIN_ACCOUNT_LIMIT,
    );
  }

  /** A successful sign-in forgets the account's failures. */
  async reset(email: string) {
    await this.store.clear(`login:account:${this.accountDigest(email)}`);
  }

  private async hit(key: string, limit: number) {
    const { count, resetAt } = await this.store.hit(key, LOGIN_WINDOW_MS);
    if (count > limit) {
      const seconds = Math.ceil((resetAt.getTime() - Date.now()) / 1000);
      throw new LoginThrottledException(Math.max(1, seconds));
    }
  }

  private accountDigest(email: string) {
    return createHash('sha256')
      .update(email.toLowerCase().trim())
      .digest('hex');
  }
}
