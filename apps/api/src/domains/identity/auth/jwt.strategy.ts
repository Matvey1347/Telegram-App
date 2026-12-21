import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import type { Request } from 'express';
import { PrismaService } from '../../../prisma/prisma.service';
import { checkSessionOrigin, sessionFromCookie } from './session-cookie';

const bearer = ExtractJwt.fromAuthHeaderAsBearerToken();

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([bearer, sessionFromCookie]),
      passReqToCallback: true,
      ignoreExpiration: false,
      secretOrKey: configService.get<string>('JWT_SECRET', 'dev-secret'),
    });
  }

  async validate(
    request: Request,
    payload: { sub: string; email: string; ver?: number },
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { authVersion: true },
    });
    // Tokens issued before authVersion existed are version zero. They remain
    // valid until the first password reset increments the persisted version.
    if (!user || (payload.ver ?? 0) !== user.authVersion) {
      throw new UnauthorizedException(
        'Session is invalid. Please sign in again.',
      );
    }
    if (!bearer(request)) checkSessionOrigin(request);
    return payload;
  }
}
