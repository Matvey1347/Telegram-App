import Stripe from 'stripe';
import { TokenEncryptionService } from '../../../common/security/token-encryption.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { StripeWebhookService } from './stripe-webhook.service';

describe('StripeWebhookService.receive', () => {
  const stripe = new Stripe('test');
  const secret = 'fixture';
  const config = {
    workspaceId: 'workspace',
    botIntegrationId: 'bot',
    mode: 'TEST',
    webhookSecretEncrypted: 'encrypted',
    webhookSecretIv: 'iv',
    webhookSecretAuthTag: 'tag',
  };

  function setup(botIntegrationId: string | null = config.botIntegrationId) {
    const rows = [
      { id: 'own', workspaceId: 'workspace', botIntegrationId: 'bot' },
      { id: 'other', workspaceId: 'workspace', botIntegrationId: 'other-bot' },
      {
        id: 'foreign',
        workspaceId: 'elsewhere',
        botIntegrationId: 'foreign-bot',
      },
    ];
    type Row = (typeof rows)[number];
    const lookup = ({ where }: { where: Partial<Row> }) =>
      rows.find((row) =>
        Object.entries(where).every(
          ([key, value]) => row[key as keyof Row] === value,
        ),
      ) ?? null;
    const update = jest.fn();
    const db = {
      botBillingProviderConfig: {
        findFirst: () => ({ ...config, botIntegrationId }),
      },
      telegramBotIntegration: {
        findFirst: ({ where }: { where: { id: string } }) =>
          where.id === 'foreign-bot' ? null : { id: where.id },
      },
      botSubscription: { findUnique: lookup, findFirst: lookup, update },
      botBillingEvent: { findFirst: () => null, create: jest.fn() },
      $transaction: (run: (tx: unknown) => Promise<void>) => run(db),
    };
    const service = new StripeWebhookService(
      db as unknown as PrismaService,
      { decrypt: () => secret } as unknown as TokenEncryptionService,
    );
    function receive(subscriptionId: string) {
      const payload = JSON.stringify({
        id: 'evt_' + subscriptionId,
        type: 'invoice.paid',
        created: 1700000000,
        livemode: false,
        data: {
          object: { metadata: { subscriptionId, botIntegrationId: 'bot' } },
        },
      });
      const signature = stripe.webhooks.generateTestHeaderString({
        payload,
        secret,
      });
      return service.receive('config', signature, Buffer.from(payload));
    }
    return { receive, update };
  }

  it('acknowledges another bot’s subscription exactly like a missing one without updating either', async () => {
    const { receive, update } = setup();
    const missing = await receive('missing');
    expect(missing).toEqual({ received: true, duplicate: false });
    await expect(receive('other')).resolves.toEqual(missing);
    await expect(receive('foreign')).resolves.toEqual(missing);
    expect(update).not.toHaveBeenCalled();
  });

  it('answers unknown, unfinished and configured endpoints identically before authentication', async () => {
    const failure = async (found: object | null) => {
      const service = new StripeWebhookService(
        {
          botBillingProviderConfig: { findFirst: () => found },
        } as unknown as PrismaService,
        { decrypt: () => secret } as unknown as TokenEncryptionService,
      );
      try {
        await service.receive('config', 'bad', Buffer.from('{}'));
      } catch (error) {
        const http = error as {
          getStatus(): number;
          getResponse(): unknown;
        };
        return [http.getStatus(), http.getResponse()];
      }
      throw new Error('expected rejection');
    };
    const missing = await failure(null);
    expect(await failure({ ...config, webhookSecretEncrypted: null })).toEqual(
      missing,
    );
    expect(await failure(config)).toEqual(missing);
  });

  it('scopes workspace endpoints to the bot in event metadata', async () => {
    const { receive, update } = setup(null);
    await expect(receive('foreign')).resolves.toEqual(await receive('missing'));
    await receive('other');
    expect(update).not.toHaveBeenCalled();
  });

  it('activates the matching subscription on payment', async () => {
    const { receive, update } = setup();
    await receive('own');
    expect(update).toHaveBeenCalledWith({
      where: { id: 'own' },
      data: { status: 'ACTIVE' },
    });
  });
});
