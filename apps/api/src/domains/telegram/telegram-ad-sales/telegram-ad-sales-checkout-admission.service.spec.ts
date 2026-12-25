import { TelegramAdSalesCheckoutAdmissionService } from './telegram-ad-sales-checkout-admission.service';
import type { CreateTelegramAdSaleCheckoutDto } from './dto';

const NOW = new Date('2026-12-24T12:00:00Z');
const KEY = 'checkout-key-0001';
const draft = { text: 'Ad text', buttonRows: [] };

function checkoutDto(
  changes: Record<string, unknown> = {},
): CreateTelegramAdSaleCheckoutDto {
  return {
    placements: [
      {
        telegramChannelId: 'c1',
        scheduledAt: '2026-12-25T12:00:00Z',
        managedPostDraft: draft,
      },
      {
        telegramChannelId: 'c2',
        scheduledAt: '2026-12-24T15:00:00Z',
        managedPostDraft: draft,
      },
      { telegramChannelId: 'c3', scheduledAt: '2026-12-24T13:00:00Z' },
    ],
    payment: { accountId: 'a1', amount: 10 },
    ...changes,
  } as unknown as CreateTelegramAdSaleCheckoutDto;
}

const sale = (changes: Record<string, unknown> = {}) => ({
  id: 's1',
  title: null,
  advertiserName: 'Advertiser',
  createdAt: NOW.toISOString(),
  placements: ['c1', 'c2', 'c3'].map((channel, index) => ({
    id: `p${index + 1}`,
    telegramChannelId: channel,
    scheduledAt: [
      '2026-12-25T12:00:00.000Z',
      '2026-12-24T15:00:00.000Z',
      '2026-12-24T13:00:00.000Z',
    ][index],
  })),
  ...changes,
});

function setup() {
  const jobs = {
    findReplay: jest.fn().mockResolvedValue(null),
    admit: jest.fn().mockResolvedValue({ job: { id: 'j1' }, replayed: false }),
  };
  const checkout = { create: jest.fn().mockResolvedValue(sale()) };
  const sales = { getSale: jest.fn().mockResolvedValue(sale()) };
  const workspace = {
    resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('w1'),
  };
  const service = new TelegramAdSalesCheckoutAdmissionService(
    workspace as never,
    checkout as never,
    sales as never,
    jobs as never,
  );
  return { service, jobs, checkout, sales };
}

describe('TelegramAdSalesCheckoutAdmissionService', () => {
  beforeEach(() => jest.useFakeTimers({ now: NOW }));
  afterEach(() => jest.useRealTimers());

  it('saves the sale under the request key and starts a job for its posts', async () => {
    const { service, jobs, checkout } = setup();

    const result = await service.admit('u1', checkoutDto(), KEY);

    expect(checkout.create).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({
        idempotencyKey: KEY,
        payment: expect.objectContaining({ idempotencyKey: KEY }),
      }),
    );
    expect(jobs.admit).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: 'w1',
        actorUserId: 'u1',
        kind: 'ad_sale.checkout',
        idempotencyKey: KEY,
        subject: { type: 'TELEGRAM_AD_SALE', id: 's1', title: 'Advertiser' },
        payload: {
          drafts: { p1: draft, p2: draft },
          admittedAt: NOW.toISOString(),
        },
        total: 4,
        phase: 'CREATING_POSTS',
        // The nearest placement that has a post, not the draftless one.
        deadlineAt: new Date('2026-12-24T15:00:00Z'),
      }),
    );
    expect(result).toEqual({
      sale: sale(),
      job: { id: 'j1' },
      replayed: false,
    });
  });

  it('refuses a post for two places of one channel at one time before saving', async () => {
    const { service, checkout } = setup();
    const placements = [undefined, draft].map((managedPostDraft) => ({
      telegramChannelId: 'c2',
      scheduledAt: '2026-12-24T15:00:00Z',
      managedPostDraft,
    }));

    await expect(
      service.admit('u1', checkoutDto({ placements }), KEY),
    ).rejects.toThrow('one channel at one time');
    expect(checkout.create).not.toHaveBeenCalled();
  });

  it('answers a repeat with the same job and saves nothing again', async () => {
    const { service, jobs, checkout, sales } = setup();
    jobs.findReplay.mockResolvedValue({
      job: { id: 'j1', subject: { id: 's1' } },
      replayed: true,
    });

    const result = await service.admit('u1', checkoutDto(), KEY);

    expect(sales.getSale).toHaveBeenCalledWith('u1', 's1');
    expect(checkout.create).not.toHaveBeenCalled();
    expect(jobs.admit).not.toHaveBeenCalled();
    expect(result).toMatchObject({ job: { id: 'j1' }, replayed: true });
  });

  it('compares a repeat by the whole request, under the same key', async () => {
    const { service, jobs } = setup();

    await service.admit('u1', checkoutDto(), KEY);

    const [request] = jobs.findReplay.mock.calls[0] as [
      { fingerprint: unknown },
    ];
    expect(request.fingerprint).toMatchObject({
      idempotencyKey: KEY,
      placements: [{ managedPostDraft: draft }, {}, {}],
    });
    expect(jobs.admit).toHaveBeenCalledWith(expect.objectContaining(request));
  });

  it('does not schedule again for a sale older than the kept jobs', async () => {
    const { service, jobs, checkout } = setup();
    const old = sale({ createdAt: '2026-12-01T00:00:00Z' });
    checkout.create.mockResolvedValue(old);

    await expect(service.admit('u1', checkoutDto(), KEY)).resolves.toEqual({
      sale: old,
      job: null,
      replayed: true,
    });
    expect(jobs.admit).not.toHaveBeenCalled();
  });

  it('keeps the request of a sale without posts too, so its key cannot add them', async () => {
    const { service, jobs } = setup();
    const placements = [
      { telegramChannelId: 'c3', scheduledAt: '2026-12-24T13:00:00Z' },
    ];

    await service.admit('u1', checkoutDto({ placements }), KEY);

    // The job holds the fingerprint: the same key with posts is then refused.
    expect(jobs.admit).toHaveBeenCalledWith(
      expect.objectContaining({
        fingerprint: expect.objectContaining({ placements }),
        payload: { drafts: {}, admittedAt: NOW.toISOString() },
        total: 0,
        phase: 'SAVING',
        deadlineAt: null,
      }),
    );
  });

  it('refuses drafts above the job limit before anything is saved', async () => {
    const { service, checkout } = setup();
    const placements = [
      {
        telegramChannelId: 'c1',
        scheduledAt: '2026-12-25T12:00:00Z',
        managedPostDraft: { text: 'я'.repeat(140_000) },
      },
    ];

    await expect(
      service.admit('u1', checkoutDto({ placements }), KEY),
    ).rejects.toThrow('too large');
    expect(checkout.create).not.toHaveBeenCalled();
  });
});
