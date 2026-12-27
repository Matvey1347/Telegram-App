import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Server } from 'node:http';
import request from 'supertest';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { TelegramChannelsController } from './telegram-channels.controller';
import { TelegramChannelsService } from './telegram-channels.service';

describe('managed post deletion routes', () => {
  const deleteManagedPost = jest.fn().mockResolvedValue({ id: 'p1' });
  let app: INestApplication<Server>;
  const path = '/telegram-channels/c1/managed-posts/p1';

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [TelegramChannelsController],
      providers: [
        {
          provide: TelegramChannelsService,
          useValue: { deleteManagedPostForUser: deleteManagedPost },
        },
      ],
    })
      .useMocker(() => ({ require: jest.fn() }))
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const req = context.switchToHttp().getRequest<{ user: unknown }>();
          req.user = { sub: 'u1' };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    await app.init();
  });
  beforeEach(() => deleteManagedPost.mockClear());
  afterAll(() => app.close());

  it('keeps a published post when the caller deletes a planned one', async () => {
    await request(app.getHttpServer())
      .delete(`${path}/unpublished`)
      .expect(200);
    expect(deleteManagedPost.mock.calls).toEqual([
      ['u1', 'c1', 'p1', { onlyUnpublished: true }],
    ]);
  });

  it('leaves the ordinary deletion as it was', async () => {
    await request(app.getHttpServer()).delete(path).expect(200);
    expect(deleteManagedPost.mock.calls).toEqual([['u1', 'c1', 'p1']]);
  });

  // What an API without the new address does with it: the reason it is an address.
  it('deletes nothing for an address it does not know', async () => {
    await request(app.getHttpServer()).delete(`${path}/unknown`).expect(404);
    expect(deleteManagedPost).not.toHaveBeenCalled();
  });
});
