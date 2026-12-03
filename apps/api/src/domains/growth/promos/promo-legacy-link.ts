import type { Prisma } from '@prisma/client';

/**
 * Reassigning a promo must detach the former channel's historical link.
 * Preserve the exact replacement intent in text/HTML/buttons instead of
 * changing unrelated destinations or leaving a former-channel URL behind.
 */
export function detachLegacyPromoInvite(
  input: {
    text: string;
    plainText: string | null;
    formattedHtml: string | null;
    buttonRows: Prisma.JsonValue;
  },
  url?: string | null,
) {
  const replace = (value: string) =>
    url ? value.replaceAll(url, '{{invite_link}}') : value;
  if (!url) return { defaultInviteLinkId: null };
  return {
    defaultInviteLinkId: null,
    text: replace(input.text),
    plainText: input.plainText == null ? null : replace(input.plainText),
    formattedHtml:
      input.formattedHtml == null ? null : replace(input.formattedHtml),
    buttonRows: Array.isArray(input.buttonRows)
      ? input.buttonRows.map((row) =>
          Array.isArray(row)
            ? row.map((button) =>
                button &&
                typeof button === 'object' &&
                !Array.isArray(button) &&
                typeof button.url === 'string'
                  ? { ...button, url: replace(button.url) }
                  : button,
              )
            : row,
        )
      : undefined,
  };
}
