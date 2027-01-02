import type { Request, Response } from 'express';
import { PassThrough } from 'node:stream';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { TelegramCrmVideoController } from './telegram-crm-video.controller';
import { crmVideoRange } from './telegram-crm-video-range';

describe('CRM video byte ranges', () => {
  it.each([
    [undefined, { start: 0, end: 99 }],
    ['bytes=4-10', { start: 4, end: 10 }],
    ['bytes=99-', { start: 99, end: 99 }],
    ['bytes=-8', { start: 92, end: 99 }],
    ['bytes=3-300', { start: 3, end: 99 }],
    ['bytes=110-', null],
    ['bytes=1-3,4-5', null],
    ['bytes=7-4', null],
  ] as const)('resolves %s for a 100-byte file', (header, expected) => {
    expect(crmVideoRange(header, 100)).toEqual(expected);
  });
});

function harness() {
  const source = jest.fn().mockResolvedValue({ telegramMessageIdNumeric: 42 });
  const read = jest.fn(async function* () {
    yield Buffer.from('video');
  });
  const peer = { telegramUserId: 'peer', telegramAccessHash: 'hash' };
  const row = { workspaceId: 'workspace' };
  const access = {
    conversation: jest.fn().mockResolvedValue({ row }),
    withHandle: jest.fn(
      async (_user, _conversation, _mutate, _commercial, callback) =>
        callback(
          {
            chatActions: {
              streamVideo: async (_input, consume) =>
                consume({
                  size: 30_000_000,
                  mimeType: 'video/mp4',
                  fileName: 'test.mp4',
                  read,
                }),
            },
          },
          row,
          peer,
        ),
    ),
  };
  const control = new TelegramCrmVideoController(
    access as never,
    { source } as never,
    {
      encrypt: (value: string) => ({ encrypted: value }),
      decrypt: (data: { encrypted: string }) => data.encrypted,
    } as never,
  );
  const response = Object.assign(new PassThrough(), {
    setHeader: jest.fn(),
    status: jest.fn().mockReturnThis(),
    cookie: jest.fn(),
  });
  response.resume();
  return {
    access,
    source,
    read,
    control,
    response: response as unknown as Response,
  };
}

describe('CRM video stream', () => {
  it('rejects a video ticket requested from an untrusted embedded origin', async () => {
    const h = harness();
    await expect(
      h.control.ticket(
        { sub: 'user' } as never,
        'chat',
        'message',
        {
          path: '/video/ticket',
          headers: {
            origin: 'https://foreign.test',
            'x-embedded-session': '1',
          },
        } as unknown as Request,
        h.response,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(h.response.cookie as jest.Mock).not.toHaveBeenCalled();
  });
  it('issues a partitioned video cookie for a trusted embedded session', async () => {
    const h = harness();
    await h.control.ticket(
      { sub: 'user' } as never,
      'chat',
      'message',
      {
        path: '/video/ticket',
        secure: false,
        headers: { origin: 'http://localhost:3000', 'x-embedded-session': '1' },
      } as unknown as Request,
      h.response,
    );
    expect(h.response.cookie as jest.Mock).toHaveBeenCalledWith(
      'crm_video',
      expect.any(String),
      expect.objectContaining({
        sameSite: 'none',
        secure: true,
        partitioned: true,
        path: '/video/stream',
      }),
    );
  });
  it('authorizes the scoped ticket and streams a requested slice from a large video', async () => {
    const h = harness();
    await h.control.ticket(
      { sub: 'user' } as never,
      'chat',
      'message',
      {
        path: '/api/telegram-crm/conversations/chat/messages/message/video/ticket',
        secure: true,
        headers: {},
      } as Request,
      h.response,
    );
    const [name, value, options] = (h.response.cookie as jest.Mock).mock
      .calls[0];
    expect(options).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/api/telegram-crm/conversations/chat/messages/message/video/stream',
    });
    const request = {
      headers: { cookie: `${name}=${value}`, range: 'bytes=10000000-10000004' },
      query: {},
      method: 'GET',
    } as unknown as Request;
    await expect(
      h.control.stream('other-chat', 'message', request, harness().response),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(h.access.withHandle).not.toHaveBeenCalled();

    const { response } = harness();
    await h.control.stream('chat', 'message', request, response);
    expect(response.status).toHaveBeenCalledWith(206);
    expect(response.setHeader).toHaveBeenCalledWith(
      'Content-Range',
      'bytes 10000000-10000004/30000000',
    );
    expect(h.read).toHaveBeenCalledWith(10000000, 10000004);
  });

  it('requires a valid ticket before acquiring a Telegram session', async () => {
    const h = harness();
    await expect(
      h.control.stream(
        'chat',
        'message',
        { headers: { cookie: 'crm_video=invalid' } } as Request,
        h.response,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(h.access.withHandle).not.toHaveBeenCalled();
  });
});
