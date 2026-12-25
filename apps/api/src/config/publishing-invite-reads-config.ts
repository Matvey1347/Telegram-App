/** Set to `true` to stop link reads through publishing accounts without a release. */
export const publishingInviteReadsDisabled = (environment = process.env) =>
  /^(1|true|yes)$/i.test(
    environment.TELEGRAM_PUBLISHING_INVITE_READS_DISABLED?.trim() ?? '',
  );
