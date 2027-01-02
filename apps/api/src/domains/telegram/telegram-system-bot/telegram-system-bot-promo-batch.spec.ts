import { ConflictException } from '@nestjs/common';
import { TELEGRAM_SYSTEM_BOT_POST_IMPORT_MAX_POSTS } from '@telegram-system/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreatePromoDto, PromoBatchSettingsDto } from '../../growth/promos/dto';
import { promoBatchTitles } from '../../growth/promos/promo-batch.service';
import { TelegramSystemBotPostImportService } from './telegram-system-bot-post-import.service';
import {
  promoBatchBotMessage,
  promoBatchPostNotTaken,
} from './telegram-system-bot-promo-batch.presentation';

const scope = { chatId: '42', locale: 'ru' } as never;
const post = {
  text: 'Post',
  imageUrls: [],
  buttonRows: [],
  warnings: [],
  mediaGroupId: null,
  sourceTitle: null,
};
const workflow = (count: number, step = 'COLLECT_CONTENT') => ({
  id: 'w',
  version: 4,
  kind: 'WEBSITE_POST_IMPORT' as const,
  status: 'ACTIVE' as const,
  step,
  controlMessageId: 77,
  payload: {
    mode: 'multiple' as const,
    contents: Array.from({ length: count }, () => post),
    promoBatch: { title: 'Dima' },
  },
});

function setup(count: number) {
  const api = {
    sendMessage: jest.fn().mockResolvedValue({ message_id: 78 }),
    editMessageText: jest.fn().mockResolvedValue({}),
  };
  const store = {
    active: jest.fn().mockResolvedValue(workflow(count)),
    transition: jest.fn().mockResolvedValue(workflow(count + 1)),
    get: jest.fn(),
    websitePostImportMetadata: jest
      .fn()
      .mockResolvedValue({ status: 'COMPLETED' }),
  };
  const content = {
    capture: jest.fn().mockResolvedValue({ ok: true, content: post }),
    removeInput: jest.fn(),
  };
  const service = new TelegramSystemBotPostImportService(
    { token: 't' } as never,
    api as never,
    store as never,
    content as never,
    {} as never,
    {} as never,
  );
  return { service, api, store, content };
}

describe('promo batch in the bot', () => {
  it('asks whether that is all, in the language of the person', () => {
    const { payload, ...row } = workflow(3);
    const card = promoBatchBotMessage({ workflow: row, payload, locale: 'ru' });
    expect(card.text).toContain('Принято постов: 3. Добавить ещё или это всё?');
    expect(
      card.reply_markup.inline_keyboard.map(([button]) => button.callback_data),
    ).toEqual(['sbi:w:4:add', 'sbi:w:4:finish', 'sbi:w:4:cancel']);
    expect(
      promoBatchBotMessage({ workflow: row, payload, locale: 'en' }).text,
    ).toContain('Posts received: 3');
  });

  it('names a post after its first line with words, without markup and the emoji at its edge', () => {
    const titles = (...texts: string[]) =>
      promoBatchTitles(
        'Промо',
        texts.map((text) => ({ text })),
      );
    expect(
      titles(
        '🔥 Скидки недели\nТолько сегодня',
        '**Новый курс**\r\nСтарт в мае',
        '➖➖➖➖\n🚀\nЗапуск',
        '![💬](tg://emoji?id=1) Чат',
      ),
    ).toEqual(['Скидки недели', 'Новый курс', 'Запуск', 'Чат']);
    expect(
      promoBatchTitles('Промо', [{ text: '**Raw**', plainText: 'Words' }]),
    ).toEqual(['Words']);
  });

  it('keeps a title within its limit and never cuts an emoji in half', () => {
    const [long, emoji] = promoBatchTitles('Промо', [
      { text: 'x'.repeat(500) },
      { text: `${'x'.repeat(159)}🔥 tail` },
    ]);
    expect(long).toBe('x'.repeat(160));
    expect(emoji).toBe('x'.repeat(159));
  });

  it('numbers only posts without words', () => {
    expect(
      promoBatchTitles('Промо', [{ text: 'A' }, { text: '' }, { text: '🔥' }]),
    ).toEqual(['A', 'Промо 2', 'Промо 3']);
    expect(promoBatchTitles('Промо', [{ text: '' }])).toEqual(['Промо']);
  });

  it('lists the created promos, a large batch in part', () => {
    const { payload, ...row } = workflow(12);
    const text = promoBatchBotMessage({
      workflow: { ...row, status: 'COMPLETED' },
      payload,
      locale: 'ru',
    }).text;
    expect(text).toContain('Создано промо: 12');
    expect(text.match(/^Post$/gm)).toHaveLength(10);
    expect(text).toMatch(/…$/);
  });

  it('takes a batch without a title, but not one promo', async () => {
    const wrong = async (type: new () => object, value: object) =>
      (await validate(plainToInstance(type, value))).map(
        ({ property }) => property,
      );
    expect(await wrong(PromoBatchSettingsDto, { isClient: true })).toEqual([]);
    expect(await wrong(CreatePromoDto, { text: 'Post' })).toEqual(['title']);
  });

  it('leaves a post it could not take in the chat and answers under it', async () => {
    const { service, api, content, store } = setup(1);
    content.capture.mockResolvedValue({ ok: false });
    await service.input(scope, { message_id: 5 });
    expect(content.removeInput).not.toHaveBeenCalled();
    expect(store.transition).not.toHaveBeenCalled();
    expect(api.sendMessage).toHaveBeenCalledWith(
      't',
      expect.objectContaining({ reply_parameters: { message_id: 5 } }),
    );
  });

  it('keeps a post in the chat when the batch was finished while it was downloading', async () => {
    const { service, api, content, store } = setup(1);
    store.transition.mockRejectedValue(new ConflictException('changed'));
    store.get.mockRejectedValue(new ConflictException('no longer active'));
    await service.input(scope, { message_id: 5 });
    expect(content.removeInput).not.toHaveBeenCalled();
    expect(api.sendMessage).toHaveBeenCalledWith(
      't',
      expect.objectContaining({
        text: expect.stringContaining('не вошёл') as string,
        reply_parameters: { message_id: 5 },
      }),
    );
  });

  it('asks for the post again when the open batch could not store it', async () => {
    const { service, api, content, store } = setup(1);
    store.transition.mockRejectedValue(new ConflictException('changed'));
    store.get.mockResolvedValue(workflow(1));
    store.websitePostImportMetadata.mockResolvedValue({ status: 'ACTIVE' });
    await service.input(scope, { message_id: 5 });
    expect(content.removeInput).not.toHaveBeenCalled();
    expect(api.sendMessage).toHaveBeenCalledWith(
      't',
      expect.objectContaining({
        text: promoBatchPostNotTaken('ru', 'postFailed'),
        reply_parameters: { message_id: 5 },
      }),
    );
  });

  it('does not take the same post twice when Telegram refuses to edit the prompt', async () => {
    const { service, api } = setup(1);
    api.editMessageText.mockRejectedValue(new Error('Too Many Requests'));
    // An error here would make Telegram deliver the update again.
    await expect(service.input(scope, { message_id: 5 })).resolves.toBe(true);
    expect(api.sendMessage).not.toHaveBeenCalled();
  });

  it('says that the batch is full instead of failing the update', async () => {
    const { service, api, content } = setup(
      TELEGRAM_SYSTEM_BOT_POST_IMPORT_MAX_POSTS,
    );
    await service.input(scope, { message_id: 5 });
    expect(content.capture).not.toHaveBeenCalled();
    expect(api.editMessageText).toHaveBeenCalledWith(
      't',
      expect.objectContaining({
        text: expect.stringContaining('не больше 50') as string,
      }),
    );
  });
});
