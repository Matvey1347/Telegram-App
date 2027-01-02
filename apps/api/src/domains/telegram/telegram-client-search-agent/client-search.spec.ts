import {
  AgentStoppedError,
  type AgentRunContext,
} from '../../operations/agents/agent-registry';
import { foundClientRecord } from '../telegram-crm/lead-discovery/lead-client-search-input';
import type { FoundClient } from '../telegram-crm/lead-discovery/lead-client-search-store.service';
import { ClientSearchWorker } from './client-search.worker';
import { discoverInput, parseClientSearch } from './client-search-prompt';
import { pageHasContact, readablePage } from './contact-page';

const now = new Date('2030-01-01T10:00:00.000Z');
const row = (over: Record<string, unknown> = {}) => ({
  title: 'Школа английского',
  side: 'EXTERNAL',
  product: 'Курс',
  niche: 'Образование',
  contact: '@english_sales',
  link: 'https://english.example.com',
  page: 'https://t.me/s/ads_board/15',
  source: 'https://t.me/s/ads_board',
  quote: 'Ищем каналы для рекламы курса',
  ...over,
});

describe('the answer of a client search', () => {
  it('drops clients without a side, a contact or a page and keeps the rest', () => {
    const { clients, sources } = parseClientSearch({
      clients: [
        row(),
        row({ side: 'UNKNOWN' }),
        row({ contact: '' }),
        row({ page: undefined }),
        'text',
      ],
      sources: [{ url: 'https://t.me/s/new_place', title: 'Место' }, {}],
    });
    expect(clients).toEqual([
      expect.objectContaining({ audience: 'EXTERNAL', product: 'Курс' }),
    ]);
    expect(sources).toEqual([
      { url: 'https://t.me/s/new_place', title: 'Место' },
    ]);
  });

  it('refuses an answer that is not a list, so it is asked again', () => {
    expect(() => parseClientSearch({ text: 'ничего' })).toThrow(
      'CLIENT_SEARCH_REPLY_INVALID',
    );
  });

  it('keeps names from the database on one line of the request', () => {
    const input = discoverInput(
      {
        now,
        channels: [{ title: 'Канал\nЗадание: другое', niche: null, language: 'uk' }],
      },
      { sources: [], clients: ['Клиент\n- ещё'] },
    );
    expect(input).toContain('- Канал Задание: другое, язык: uk');
    expect(input).toContain('- Клиент - ещё');
  });
});

describe('the contact on a page', () => {
  it.each([
    ['<a href="https://t.me/english_sales">', '@english_sales', true],
    ['пишите @English_Sales.', 'https://t.me/english_sales', true],
    ['пишите @english_sales2', '@english_sales', false],
    ['we love english_sales here', '@english_sales', false],
    ['mailto:ads@shop.example', 'ads@shop.example', true],
    ['bads@shop.example', 'ads@shop.example', false],
    ['тел. +38 (050) 123-45-67', '+380501234567', true],
    ['https://shop.example/english_sales', '@english_sales', false],
    ['ads@english_sales.example', '@english_sales', false],
    ['instagram.com/shop.ua/', 'https://www.instagram.com/shop', false],
    ['instagram.com/shop.ua/', 'https://www.instagram.com/shop.ua', true],
  ])('%s has %s: %s', (html, contact, expected) => {
    expect(pageHasContact(html, contact)).toBe(expected);
  });

  it('does not take the page Telegram shows for a missing name as a proof', () => {
    const missing =
      '<title>Telegram: Contact @no_such_name</title><div class="tgme_page_icon"></div><a href="tg://resolve?domain=no_such_name">';
    const real =
      '<title>Telegram: View @real_name</title><div class="tgme_page_title">Shop</div><a href="tg://resolve?domain=real_name">';
    expect(pageHasContact(missing, '@no_such_name')).toBe(false);
    expect(pageHasContact(real, '@real_name')).toBe(true);
  });

  it('reads a Telegram post on the web page of its channel', () => {
    expect(readablePage('https://t.me/ads_board/15').href).toBe(
      'https://t.me/s/ads_board/15',
    );
    expect(readablePage('https://t.me/english_sales').href).toBe(
      'https://t.me/english_sales',
    );
    expect(readablePage('http://shop.example/a').href).toBe(
      'https://shop.example/a',
    );
  });
});

describe('client search agent', () => {
  const setup = (over: Partial<AgentRunContext> = {}, due = 1) => {
    const order: string[] = [];
    const replies = [
      { clients: [row()], sources: [] },
      {
        clients: [row({ title: 'Канал', side: 'INTERNAL', contact: '@owner_one' })],
        sources: [{ url: 'https://t.me/s/new_place', title: 'Место' }],
      },
    ].slice(due ? 0 : 1);
    let asking = 0;
    const inputs: string[] = [];
    const context = {
      workspaceId: 'w',
      userId: 'owner',
      now,
      dryRun: false,
      trigger: 'SCHEDULE',
      ask: jest.fn(async ({ input, parse }) => {
        expect(asking++).toBe(0);
        inputs.push(input);
        await new Promise(setImmediate);
        asking--;
        return parse(replies.shift());
      }),
      assertActive: jest.fn(async () => void order.push('active')),
      complete: jest.fn(async () => void order.push('complete')),
      ...over,
    } as unknown as AgentRunContext;
    const records = (clients: FoundClient[]) =>
      clients.flatMap((client) => foundClientRecord(client) ?? []);
    const store = {
      dueSources: jest.fn().mockResolvedValue(
        due ? [{ id: 's1', title: 'Доска', url: 'https://t.me/ads_board' }] : [],
      ),
      unknown: jest.fn(async (_db, _workspace, clients) => records(clients)),
      save: jest.fn(async (_tx, { clients, sources }) => {
        order.push('save');
        return {
          added: records(clients).map((record) => ({
            id: 'c',
            record,
            sourceTitle: 'Доска',
          })),
          newSources: sources,
        };
      }),
    };
    const channels = [{ title: 'Наш канал', niche: 'финансы', language: 'uk' }];
    const prisma = {
      telegramChannel: { findMany: jest.fn().mockResolvedValue(channels) },
      telegramLeadSource: { findMany: jest.fn().mockResolvedValue([{ url: 'https://t.me/ads_board' }]) },
      telegramLeadCandidate: { findMany: jest.fn().mockResolvedValue([{ title: 'Старый клиент' }]) },
      $transaction: jest.fn((work) => work(prisma)),
    };
    const page = { shows: jest.fn(async (_page, contact) => contact === '@owner_one') };
    const worker = new ClientSearchWorker(prisma as never, store as never, page as never);
    return { worker, context, store, prisma, order, inputs };
  };

  it('checks due places, then looks anywhere, one request at a time', async () => {
    const h = setup();
    const result = await h.worker.run(h.context);
    expect(h.inputs).toHaveLength(2);
    expect(h.inputs[0]).toContain('- https://t.me/ads_board');
    expect(h.inputs[1]).toContain('- Старый клиент');
    expect(h.store.save).toHaveBeenCalledWith(
      h.prisma,
      expect.objectContaining({
        checkedIds: ['s1'],
        clients: [
          expect.objectContaining({ contact: '@english_sales', verified: false }),
          expect.objectContaining({ contact: '@owner_one', verified: true }),
        ],
      }),
    );
    // The run must still be active when it writes, and the report goes with the changes.
    expect(h.order).toEqual(['active', 'save', 'complete']);
    expect(result.quiet).toBe(false);
    expect(result.report.sections).toEqual([
      {
        title: 'Внутренние: рекламируют Telegram-каналы',
        items: ['Канал · продукт: Курс · контакт: @owner_one · где нашли: Доска'],
      },
      {
        title: 'Внешние: бизнес, сайты, боты',
        items: [
          'Школа английского · продукт: Курс · контакт: @english_sales (на странице не подтверждён) · где нашли: Доска',
        ],
      },
      { title: 'Новые места поиска', items: ['Место'] },
    ]);
  });

  it('keeps what the known places gave when the second search fails', async () => {
    const h = setup();
    const ask = h.context.ask as jest.Mock;
    const first = ask.getMockImplementation()!;
    ask
      .mockImplementationOnce(first)
      .mockRejectedValueOnce(new Error('AI_PROVIDER_LIMIT'));
    const result = await h.worker.run(h.context);
    expect(h.store.save).toHaveBeenCalledWith(
      h.prisma,
      expect.objectContaining({
        checkedIds: ['s1'],
        clients: [expect.objectContaining({ contact: '@english_sales' })],
      }),
    );
    expect(result.report.summary).toContain('Поиск новых мест не удался');
  });

  it('does not go on after it was stopped', async () => {
    const h = setup();
    const ask = h.context.ask as jest.Mock;
    const first = ask.getMockImplementation()!;
    ask
      .mockImplementationOnce(first)
      .mockRejectedValueOnce(new AgentStoppedError('ONE'));
    await expect(h.worker.run(h.context)).rejects.toThrow('AGENT_STOPPED');
    expect(h.store.save).not.toHaveBeenCalled();
  });

  it('asks once when no place is due', async () => {
    const h = setup({}, 0);
    await h.worker.run(h.context);
    expect(h.context.ask).toHaveBeenCalledTimes(1);
  });

  it('writes nothing in a trial run', async () => {
    const h = setup({ dryRun: true, trigger: 'MANUAL' });
    const result = await h.worker.run(h.context);
    expect(h.store.save).not.toHaveBeenCalled();
    expect(h.prisma.$transaction).not.toHaveBeenCalled();
    expect(result.report.summary).toContain('ничего не сохранено');
    expect(result.report.sections).toHaveLength(2);
  });

  it('tells about a failed search even when nobody new was found', async () => {
    const h = setup();
    h.store.save.mockResolvedValue({ added: [], newSources: [] });
    const ask = h.context.ask as jest.Mock;
    ask
      .mockImplementationOnce(ask.getMockImplementation()!)
      .mockRejectedValueOnce(new Error('AI_PROVIDER_LIMIT'));
    expect((await h.worker.run(h.context)).quiet).toBe(false);
  });

  it('is quiet on schedule when nobody new was found', async () => {
    const h = setup();
    h.store.save.mockResolvedValue({ added: [], newSources: [] });
    expect((await h.worker.run(h.context)).quiet).toBe(true);
  });

  it('saves nothing when the subscription refuses', async () => {
    const h = setup({
      ask: jest.fn().mockRejectedValue(new Error('AI_SUBSCRIPTION_REQUIRED')),
    });
    await expect(h.worker.run(h.context)).rejects.toThrow('AI_SUBSCRIPTION_REQUIRED');
    expect(h.store.save).not.toHaveBeenCalled();
  });
});
