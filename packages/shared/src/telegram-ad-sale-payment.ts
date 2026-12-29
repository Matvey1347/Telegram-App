/** The answer (409) to a repeated deal payment whose key already has a payment that was changed or cancelled since. */
export const PAYMENT_KEY_TAKEN =
  "Payment idempotency key already belongs to a different or edited payment";
