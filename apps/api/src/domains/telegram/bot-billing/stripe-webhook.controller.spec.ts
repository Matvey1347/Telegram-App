import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import Stripe from 'stripe';
import { TokenEncryptionService } from '../../../common/security/token-encryption.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { StripeWebhookController } from './stripe-webhook.controller';
import { StripeWebhookService } from './stripe-webhook.service';

describe('Stripe webhook authentication', () => {
  let app: INestApplication;
  const secret = randomUUID();
  const payload = JSON.stringify({
    id: 'evt_test',
    type: 'customer.created',
    livemode: false,
    data: { object: {} },
  });
  const sign = (key: string) =>
    Stripe.webhooks.generateTestHeaderString({ payload, secret: key });
  const post = (id: string, signature: string) =>
    request(app.getHttpServer())
      .post('/billing/webhooks/stripe/' + id)
      .set('stripe-signature', signature)
      .type('json')
      .send(payload);

  beforeAll(async () => {
    const config = {
      workspaceId: 'other-workspace',
      botIntegrationId: 'bot',
      mode: 'TEST',
      webhookSecretEncrypted: 'encrypted',
      webhookSecretIv: 'iv',
      webhookSecretAuthTag: 'tag',
    };
    const configs = new Map<string, Partial<typeof config>>([
      ['configured', config],
      ['broken', { ...config, webhookSecretEncrypted: 'broken' }],
      ['incomplete', { ...config, webhookSecretIv: undefined }],
    ]);
    const moduleRef = await Test.createTestingModule({
      controllers: [StripeWebhookController],
      providers: [
        StripeWebhookService,
        {
          provide: TokenEncryptionService,
          useValue: {
            decrypt: ({ encrypted }: { encrypted: string }) => {
              if (encrypted === 'broken') throw new Error('Decryption failed');
              return secret;
            },
          },
        },
        {
          provide: PrismaService,
          useValue: {
            botBillingProviderConfig: {
              findFirst: ({ where }: { where: { id: string } }) =>
                configs.get(where.id) ?? null,
            },
            telegramBotIntegration: { findFirst: () => ({ id: 'bot' }) },
            botBillingEvent: { findFirst: () => ({ id: 'prior-event' }) },
          },
        },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    await app.init();
  });

  afterAll(() => app.close());

  it('hides configuration existence and completeness from callers with invalid signatures', async () => {
    const invalid = sign(randomUUID());
    const configured = await post('configured', invalid).expect(400);
    for (const id of ['absent', 'incomplete', 'broken']) {
      await post(id, invalid).expect(configured.status, configured.body);
    }
  });

  it('acknowledges a correctly signed repeat delivery', async () => {
    await post('configured', sign(secret)).expect(201, {
      received: true,
      duplicate: true,
    });
  });
});
