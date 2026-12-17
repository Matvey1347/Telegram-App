import { ForbiddenException } from '@nestjs/common';
import { TelegramChannelImportController } from './telegram-channel-import.controller';

describe('TelegramChannelImportController authorization', () => {
  const user = { sub: 'user-1' } as never;
  const setup = (granted: string[]) => {
    const imports = {
      importChannel: jest.fn().mockResolvedValue({}),
      importChannels: jest.fn().mockResolvedValue({}),
    };
    const streamResponse = { stream: jest.fn().mockResolvedValue(undefined) };
    const authorization = {
      require: jest.fn(async (_u: string, key: string) => {
        if (!granted.includes(key)) throw new ForbiddenException(key);
      }),
    };
    const controller = new TelegramChannelImportController(
      imports as never,
      streamResponse as never,
      authorization as never,
    );
    return { controller, imports, streamResponse };
  };

  it('investor cannot import channels', async () => {
    const { controller, imports, streamResponse } = setup(['channels.view']);
    const d = {} as never;
    const r = {} as never;
    await expect(controller.import(user, d)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.importStream(user, d, r)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.importBatchStream(user, d, r)).rejects.toBeInstanceOf(ForbiddenException);
    expect(imports.importChannel).not.toHaveBeenCalled();
    expect(streamResponse.stream).not.toHaveBeenCalled();
  });

  it('channels.create allows import', async () => {
    const { controller, imports } = setup(['channels.create']);
    await controller.import(user, {} as never);
    expect(imports.importChannel).toHaveBeenCalled();
  });
});
