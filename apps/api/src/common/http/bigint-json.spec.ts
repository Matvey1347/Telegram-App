import { Controller, Get } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { serializeBigIntInJson } from './bigint-json';

@Controller('channels')
class ChannelsController {
  @Get()
  list() {
    return {
      items: [{ inviteMembershipLastEventId: 9007199254740993n, other: null }],
    };
  }
}

describe('BigInt in JSON responses', () => {
  it('sends a channel with a journal cursor as a string instead of 500', async () => {
    const module = await Test.createTestingModule({
      controllers: [ChannelsController],
    }).compile();
    const app = module.createNestApplication<NestExpressApplication>();
    serializeBigIntInJson(app);
    await app.init();

    const response = await request(app.getHttpServer()).get('/channels');

    expect(response.status).toBe(200);
    expect(response.body.items[0]).toEqual({
      inviteMembershipLastEventId: '9007199254740993',
      other: null,
    });
    await app.close();
  });
});
