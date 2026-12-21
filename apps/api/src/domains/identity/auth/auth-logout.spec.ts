import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtStrategy } from './jwt.strategy';

const request = { headers: {}, method: 'GET' } as never;

describe('logout session revocation', () => {
  it('increments authVersion so a previously issued token gets 401', async () => {
    // In-memory user row shared by the service and the JWT strategy.
    const user = { id: 'user-1', authVersion: 4 };
    const prisma = {
      user: {
        update: jest.fn(
          ({ data }: { data: { authVersion: { increment: number } } }) => {
            user.authVersion += data.authVersion.increment;
            return Promise.resolve(user);
          },
        ),
        findUnique: jest.fn(() =>
          Promise.resolve({ authVersion: user.authVersion }),
        ),
      },
    };
    const service = new AuthService(prisma as never, {} as never, {} as never);
    const strategy = new JwtStrategy(
      { get: jest.fn().mockReturnValue('s') } as unknown as ConfigService,
      prisma as never,
    );
    const token = { sub: 'user-1', email: 'a@example.test', ver: 4 };

    await expect(strategy.validate(request, token)).resolves.toEqual(token);
    await expect(service.logout('user-1')).resolves.toEqual({ success: true });
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { authVersion: { increment: 1 } },
    });
    await expect(strategy.validate(request, token)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('POST /auth/logout delegates to the service with the caller id', async () => {
    const authService = {
      logout: jest.fn().mockResolvedValue({ success: true }),
    };
    const controller = new AuthController(
      authService as never,
      {} as never,
      {} as never,
      {} as never,
    );
    await controller.logout({ sub: 'user-1', email: 'a@example.test' }, {
      clearCookie: jest.fn(),
      req: {},
    } as never);
    expect(authService.logout).toHaveBeenCalledWith('user-1');
  });
});
