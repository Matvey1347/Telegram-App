import { MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { TelegramChannelsModule } from './telegram-channels.module';

describe('AI Posting chat removal', () => {
  it('registers no ai-posting/chat route on any controller of the channels module', () => {
    const controllers: Array<{ name: string; prototype: object }> = Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, TelegramChannelsModule);
    expect(controllers.length).toBeGreaterThan(0);
    const routes = controllers.flatMap((controller) => {
      const prefix = String(Reflect.getMetadata(PATH_METADATA, controller) ?? '');
      return Object.getOwnPropertyNames(controller.prototype).flatMap((name) => {
        const handler = (controller.prototype as Record<string, unknown>)[name];
        const path = typeof handler === 'function' ? Reflect.getMetadata(PATH_METADATA, handler) : undefined;
        return path === undefined ? [] : [`${prefix}/${String(path)}`];
      });
    });
    expect(routes.length).toBeGreaterThan(0);
    expect(routes.filter((route) => /ai-posting\/chat/.test(route))).toEqual([]);
  });
});
