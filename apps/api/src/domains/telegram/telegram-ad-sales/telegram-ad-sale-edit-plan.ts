import type {
  TelegramAdSale,
  TelegramAdSalePayment,
  TelegramAdSalePlacement,
  WorkspaceJobPhase,
} from '@telegram-system/shared';
import type { TelegramAdSaleEditJobDto } from './dto';
import { savesPaymentsFirst } from './telegram-ad-sales-edit-workflow.service';

export type SaleEdit = Pick<
  TelegramAdSaleEditJobDto,
  'sale' | 'placements' | 'payments' | 'pricing'
>;
type PlacementEdit = SaleEdit['placements'][number];
type PaymentEdit = SaleEdit['payments'][number];

const PLACEMENT_FIELDS = [
  'id',
  'telegramChannelId',
  'status',
  'updatedAt',
  'scheduledAt',
  'timezone',
  'agreedPrice',
  'recommendedPrice',
  'minimumPrice',
  'currency',
  'manualPriceReason',
  'postPlan',
  'telegramAdProductId',
  'topDurationMinutesSnapshot',
  'feedDurationHoursSnapshot',
  'isPermanentSnapshot',
  'managedPostId',
  'telegramPostId',
] as const satisfies readonly (keyof TelegramAdSalePlacement)[];
const PAYMENT_FIELDS = [
  'id',
  'updatedAt',
  'accountId',
  'amount',
  'currency',
  'paidAt',
  'notes',
] as const satisfies readonly (keyof TelegramAdSalePayment)[];

type SavedPlacement = Pick<
  TelegramAdSalePlacement,
  (typeof PLACEMENT_FIELDS)[number]
>;
/** `over`: it had gone out or was cancelled when the edit was asked for. */
type PlacementBefore = SavedPlacement & { over: boolean };
type SavedPayment = Pick<
  TelegramAdSalePayment,
  (typeof PAYMENT_FIELDS)[number]
> & { allocations: { placementId: string; amount: number }[] };

/** What the person asked for and what was saved when they asked. */
export type SaleEditPayload = {
  edit: SaleEdit;
  before: { placements: PlacementBefore[]; payments: SavedPayment[] };
  admittedAt: string;
};

const pick = <T, K extends keyof T>(row: T, keys: readonly K[]) =>
  Object.fromEntries(keys.map((key) => [key, row[key] ?? null])) as Pick<T, K>;

const savedPayment = (payment: TelegramAdSalePayment): SavedPayment => ({
  ...pick(payment, PAYMENT_FIELDS),
  allocations: payment.allocations.map((item) => ({
    placementId: item.telegramAdSalePlacementId,
    amount: Number(item.amount),
  })),
});

/** Pricing the deal already has is not an edit. */
export function pricingSaved(
  sale: Pick<
    TelegramAdSale,
    | 'dealKind'
    | 'financeSkipped'
    | 'leadCount'
    | 'leadUnitPrice'
    | 'totalAgreedAmount'
    | 'placements'
  >,
  pricing: NonNullable<SaleEdit['pricing']>,
) {
  const agreed = Number(
    sale.totalAgreedAmount ??
      sale.placements.reduce((sum, item) => sum + Number(item.agreedPrice), 0),
  );
  return (
    sale.dealKind === pricing.dealKind &&
    (pricing.dealKind === 'PLACEMENT' ||
      ((sale.leadCount ?? null) === (pricing.count ?? null) &&
        (sale.leadUnitPrice == null
          ? pricing.unitPrice == null
          : pricing.unitPrice != null &&
            Number(sale.leadUnitPrice) === pricing.unitPrice) &&
        (pricing.paymentLater
          ? sale.financeSkipped !== true && agreed === 0
          : pricing.unitPrice !== undefined &&
            pricing.count !== undefined &&
            Math.round(agreed * 100) ===
              Math.round(pricing.unitPrice * 100) * pricing.count)))
  );
}

const WAITS = ['DRAFT', 'RESERVED', 'SCHEDULED'];
/** The post is out, also before its placement is told so, or will never go. */
const placementOver = (
  row: Pick<TelegramAdSalePlacement, 'status' | 'publishedAt' | 'managedPost'>,
) =>
  !WAITS.includes(row.status) ||
  Boolean(row.publishedAt) ||
  row.managedPost?.status === 'PUBLISHED';

export function saleEditPayload(
  { sale: details, placements, payments, pricing }: SaleEdit,
  sale: TelegramAdSale,
  admittedAt: Date,
): SaleEditPayload {
  const saved = <T extends { id: string }>(
    rows: T[],
    edits: { id: string }[],
  ) => rows.filter((row) => edits.some((edit) => edit.id === row.id));
  return {
    edit: {
      placements,
      payments,
      ...(details ? { sale: details } : {}),
      ...(pricing && !pricingSaved(sale, pricing) ? { pricing } : {}),
    },
    before: {
      placements: saved(sale.placements, placements).map((row) => ({
        ...pick(row, PLACEMENT_FIELDS),
        over: placementOver(row),
      })),
      payments: saved(sale.payments ?? [], payments).map(savedPayment),
    },
    admittedAt: admittedAt.toISOString(),
  };
}

export type SaleEditStep = { phase: WorkspaceJobPhase } & (
  | { type: 'sale'; data: NonNullable<SaleEdit['sale']> }
  | { type: 'payment'; edit: PaymentEdit }
  | {
      type: 'post' | 'placement' | 'newPost' | 'schedule' | 'attachment';
      edit: PlacementEdit;
    }
  | { type: 'pricing'; data: NonNullable<SaleEdit['pricing']> }
);

/**
 * The steps in the order of the edit, the same on every run: they follow from
 * the request and from what was saved when it was made, never from what an
 * earlier run has changed.
 */
export function saleEditSteps({
  edit,
  before,
}: SaleEditPayload): SaleEditStep[] {
  // Feeds the deal total, so it is zeroed after payments and prices.
  const { externalAgreedAmount, ...details } = edit.sale ?? {};
  const payments = edit.payments.map(
    (payment): SaleEditStep => ({
      type: 'payment',
      phase: 'SAVING',
      edit: payment,
    }),
  );
  const paymentsFirst = savesPaymentsFirst(edit.placements, before.placements);
  const placements = edit.placements.flatMap((placement): SaleEditStep[] => {
    const saved = before.placements.find(({ id }) => id === placement.id);
    const draft = Boolean(placement.managedPostDraft);
    const step = (
      type: 'post' | 'placement' | 'newPost' | 'schedule' | 'attachment',
      phase: WorkspaceJobPhase = 'SAVING',
    ) => ({ type, phase, edit: placement });
    return [
      ...(draft && saved?.managedPostId ? [step('post')] : []),
      step('placement'),
      ...(draft && !saved?.managedPostId
        ? [step('newPost', 'CREATING_POSTS')]
        : []),
      ...(draft && saved?.status === 'RESERVED'
        ? [step('schedule', 'SCHEDULING')]
        : []),
      ...(placement.postAttachment ? [step('attachment')] : []),
    ];
  });
  return [
    ...(Object.keys(details).length
      ? [{ type: 'sale' as const, phase: 'SAVING' as const, data: details }]
      : []),
    ...(paymentsFirst ? payments : []),
    ...placements,
    ...(paymentsFirst ? [] : payments),
    ...(externalAgreedAmount === undefined
      ? []
      : [
          {
            type: 'sale' as const,
            phase: 'SAVING' as const,
            data: { externalAgreedAmount },
          },
        ]),
    ...(edit.pricing
      ? [
          {
            type: 'pricing' as const,
            phase: 'SAVING' as const,
            data: edit.pricing,
          },
        ]
      : []),
  ];
}

/** One field: as it is now, as it was at the request, as it was asked to be. */
type Field = [now: unknown, before: unknown, target: unknown];

/**
 * Whether a record still waits for its edit. A record that changed since the
 * request may carry this very edit, whole or in part, from a run that was cut
 * short; a value nobody asked for here is somebody else's and is not undone.
 */
function editState(unchanged: boolean, fields: Field[]) {
  if (unchanged) return 'WAITING';
  if (fields.every(([now, , target]) => now === target)) return 'SAVED';
  return fields.every(
    ([now, before, target]) => now === target || now === before,
  )
    ? 'WAITING'
    : 'CHANGED';
}

const time = (value: string) => Date.parse(value);
const text = (value: string | null | undefined) => value?.trim() || null;
const sameVersion = (now: string, expected: string) =>
  time(now) === time(expected);

export function placementEditState(
  edit: PlacementEdit,
  before: PlacementBefore,
  now: TelegramAdSalePlacement,
) {
  const field = <T>(
    asked: T | null | undefined,
    read: (row: SavedPlacement) => unknown,
    target: unknown = asked,
    named = asked !== undefined,
  ): Field[] => (named ? [[read(now), read(before), target]] : []);
  const product = text(edit.telegramAdProductId);
  // Without a price-list format the feed is named, `null` for none at all.
  const namesFeed =
    edit.feedDurationHours != null ||
    (edit.feedDurationHours === null && !product);
  const state = editState(
    sameVersion(now.updatedAt, edit.expectedUpdatedAt ?? before.updatedAt),
    [
      ...field(
        edit.scheduledAt,
        (row) => time(row.scheduledAt),
        time(edit.scheduledAt),
      ),
      ...field(edit.timezone, (row) => row.timezone),
      ...field(edit.agreedPrice, (row) => Number(row.agreedPrice)),
      ...field(
        edit.recommendedPrice,
        (row) => Number(row.recommendedPrice),
        edit.recommendedPrice,
        edit.recommendedPrice != null,
      ),
      ...field(
        edit.minimumPrice,
        (row) => Number(row.minimumPrice),
        edit.minimumPrice,
        edit.minimumPrice != null,
      ),
      ...field(edit.currency, (row) => row.currency),
      ...field(
        edit.manualPriceReason,
        (row) => text(row.manualPriceReason),
        text(edit.manualPriceReason),
      ),
      ...field(edit.postPlan, (row) => row.postPlan ?? null),
      ...field(
        edit.telegramAdProductId,
        (row) => row.telegramAdProductId,
        product,
      ),
      ...field(
        edit.topDurationMinutes,
        (row) => row.topDurationMinutesSnapshot,
        edit.topDurationMinutes,
        edit.topDurationMinutes != null,
      ),
      ...field(
        edit.feedDurationHours,
        (row) => row.feedDurationHoursSnapshot,
        edit.feedDurationHours,
        namesFeed,
      ),
      ...field(
        edit.isPermanent,
        (row) => row.isPermanentSnapshot,
        edit.isPermanent,
        edit.isPermanent != null,
      ),
    ],
  );
  // What was asked of a waiting post means nothing to one that is out.
  return state === 'WAITING' && !before.over && placementOver(now)
    ? 'CHANGED'
    : state;
}

const shares = (rows: { placementId: string; amount: number }[]) =>
  JSON.stringify(
    rows.map((row) => [row.placementId, Number(row.amount)]).sort(),
  );

export function paymentEditState(
  edit: PaymentEdit,
  before: SavedPayment,
  current: TelegramAdSalePayment,
) {
  const now = savedPayment(current);
  return editState(
    sameVersion(now.updatedAt, edit.expectedUpdatedAt ?? before.updatedAt),
    [
      ...(edit.accountId === undefined
        ? []
        : [[now.accountId, before.accountId, edit.accountId] as Field]),
      [Number(now.amount), Number(before.amount), edit.amount],
      [now.currency, before.currency, edit.currency],
      [time(now.paidAt), time(before.paidAt), time(edit.paidAt)],
      [
        shares(now.allocations),
        shares(before.allocations),
        shares(edit.allocations),
      ],
      ...(edit.notes === undefined
        ? []
        : [[text(now.notes), text(before.notes), text(edit.notes)] as Field]),
    ],
  );
}
