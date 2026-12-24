import { ValidateBy, type ValidationOptions } from 'class-validator';
import { findTelegramHtmlViolation } from '@telegram-system/shared';

/** Server guard for stored post HTML; rejects instead of rewriting the text. */
export function IsTelegramFormattedHtml(options?: ValidationOptions) {
  return ValidateBy(
    {
      name: 'isTelegramFormattedHtml',
      validator: {
        validate: (value: unknown) =>
          typeof value === 'string' && !findTelegramHtmlViolation(value),
        defaultMessage: (args) =>
          `${args?.property} ${
            typeof args?.value === 'string'
              ? findTelegramHtmlViolation(args.value)
              : 'must be a string'
          }`,
      },
    },
    options,
  );
}
