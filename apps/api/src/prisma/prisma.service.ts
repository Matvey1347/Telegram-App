import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { config } from 'dotenv';

if (process.env.PRODUCTION_RECOVERY_ENABLED !== 'true') {
  config({ path: '../../.env', quiet: true });
}

/** How long a disconnect waits for open transactions: after the 20 s task drain about 5 s are left. */
const TRANSACTION_DRAIN_MS = 3_000;

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly openTransactions = new Set<Promise<void>>();

  constructor() {
    const databaseUrl = process.env.DATABASE_URL;

    if (!databaseUrl) {
      throw new Error('DATABASE_URL is not defined');
    }

    const adapter = new PrismaPg({
      connectionString: databaseUrl,
    });

    super({
      adapter,
    });

    // Wrapped here, not overridden: an override would lose Prisma's result types.
    const open = this.openTransactions;
    // eslint-disable-next-line @typescript-eslint/unbound-method -- applied to the caller's `this` below
    const transaction = this.$transaction as (
      ...args: unknown[]
    ) => Promise<unknown>;
    this.$transaction = function (this: PrismaService, ...args: unknown[]) {
      const running = transaction.apply(this, args) as Promise<unknown>;
      const forget = () => void open.delete(settled);
      const settled: Promise<void> = running.then(forget, forget);
      open.add(settled);
      return running;
    } as typeof this.$transaction;
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }

  /**
   * Prisma waits for the connection of a transaction that is just opening, and
   * that transaction waits for the disconnect: both hang until the transaction
   * times out (up to a minute), and no later shutdown hook runs. So open
   * transactions finish first.
   */
  override async $disconnect() {
    const deadline = Date.now() + TRANSACTION_DRAIN_MS;
    while (this.openTransactions.size && Date.now() < deadline) {
      let giveUp: NodeJS.Timeout | undefined;
      await Promise.race([
        Promise.all(this.openTransactions),
        new Promise((resolve) => {
          giveUp = setTimeout(resolve, deadline - Date.now());
        }),
      ]);
      clearTimeout(giveUp);
    }
    await super.$disconnect();
  }
}
