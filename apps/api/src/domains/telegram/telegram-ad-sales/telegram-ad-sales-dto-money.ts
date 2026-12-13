import { ValidateBy, type ValidationOptions } from 'class-validator';
import { MONEY_FRACTION_DIGITS, fitsMoneyColumn } from './domain/decimal';

/** A money value the DECIMAL(65,30) column stores as sent: at most 30 digits after the decimal point. */
export const FitsMoneyColumn = (options?: ValidationOptions) =>
  ValidateBy(
    {
      name: 'fitsMoneyColumn',
      validator: {
        validate: (value: unknown) =>
          typeof value !== 'number' ||
          !Number.isFinite(value) ||
          fitsMoneyColumn(value),
        defaultMessage: () =>
          `$property can have at most ${MONEY_FRACTION_DIGITS} digits after the decimal point`,
      },
    },
    options,
  );
