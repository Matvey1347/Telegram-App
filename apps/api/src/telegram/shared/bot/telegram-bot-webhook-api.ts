type WebhookTransport = {
  call<T>(
    token: string,
    method: string,
    body: Record<string, unknown>,
    httpMethod?: 'GET' | 'POST',
    cancellation?: AbortSignal,
  ): Promise<T>;
};

/** How updates reach the bot: the webhook registration or long polling. */
export class TelegramBotWebhookApi {
  constructor(private readonly transport: WebhookTransport) {}

  async setWebhook(
    token: string,
    url: string,
    secretToken: string,
    allowedUpdates?: readonly string[],
  ) {
    return this.transport.call<boolean>(token, 'setWebhook', {
      url,
      secret_token: secretToken,
      drop_pending_updates: false,
      ...(allowedUpdates && { allowed_updates: allowedUpdates }),
    });
  }

  async deleteWebhook(token: string) {
    return this.transport.call<boolean>(token, 'deleteWebhook', {
      drop_pending_updates: false,
    });
  }

  async getWebhookInfo(token: string) {
    return this.transport.call<Record<string, unknown>>(
      token,
      'getWebhookInfo',
      {},
      'GET',
    );
  }

  async getUpdates<TUpdate>(
    token: string,
    payload: {
      offset?: number;
      timeout?: number;
      allowed_updates?: string[];
    },
    cancellation?: AbortSignal,
  ) {
    return this.transport.call<TUpdate[]>(
      token,
      'getUpdates',
      payload,
      'POST',
      cancellation,
    );
  }
}
