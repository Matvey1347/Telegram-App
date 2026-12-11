/**
 * The API's real allocation validator and Decimal (Prisma: 20 significant digits, half up) for web tests.
 * Loaded at test runtime: the web production build type-checks every file, and API sources need the
 * generated Prisma client, which the web build does not have.
 */
type DecimalInput = ServerDecimal | number | string;
export interface ServerDecimal {
  plus(value: DecimalInput): ServerDecimal;
  minus(value: DecimalInput): ServerDecimal;
  times(value: DecimalInput): ServerDecimal;
  div(value: DecimalInput): ServerDecimal;
  gt(value: DecimalInput): boolean;
  lt(value: DecimalInput): boolean;
  lte(value: DecimalInput): boolean;
  toString(): string;
}
export type ServerPlacement = {
  id: string;
  telegramChannelId: string;
  status: string;
  publishedAt: Date | null;
  agreedPrice: ServerDecimal;
  currency: string;
  paymentAllocations: Array<{ telegramAdSalePaymentId: string; amount: ServerDecimal; currency: string; payment: { status: string } }>;
};

// The base goes through a variable so Vite does not treat this as a bundled asset URL.
const here = import.meta.url;
const api = (path: string) => new URL(`../../../../../../api/src/domains/telegram/telegram-ad-sales/${path}`, here).href;
const write = (await import(/* @vite-ignore */ api("telegram-ad-sale-payment-write.ts"))) as {
  validatePaymentAllocations(
    amount: number,
    allocations: Array<{ placementId: string; amount: number }>,
    placements: ServerPlacement[],
    isLegacyFreeSale: boolean,
    currency: string,
    paymentId?: string,
  ): void;
};
const money = (await import(/* @vite-ignore */ api("domain/decimal.ts"))) as { decimal(value: DecimalInput): ServerDecimal };

export const validatePaymentAllocations = write.validatePaymentAllocations;
export const decimal = money.decimal;
