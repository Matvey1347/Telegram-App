import { MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { TelegramChannelsModule } from './telegram-channels.module';

describe('AI Posting chat removal', () => {
  it('exposes no ai-posting/chat routes from the channels module', () => {
    const controllers: Array<new (...args: never[]) => unknown> = Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, TelegramChannelsModule);
    const prefixes = controllers.map((controller) => String(Reflect.getMetadata(PATH_METADATA, controller)));
    expect(prefixes.length).toBeGreaterThan(0);
    expect(prefixes.filter((path) => /ai-posting\/chat/.test(path))).toEqual([]);
  });
});
