import { HttpException } from '@nestjs/common';

/** An admission acknowledgement can be lost after the database committed.
 * Wake once on an uncertain infrastructure error, without replaying admission
 * or inventing a receipt. Explicit application rejections need no extra scan. */
export async function wakeAfterDurableAdmission<T>(
  admit: () => Promise<T>,
  wake: () => void,
): Promise<T> {
  let result: T;
  try {
    result = await admit();
  } catch (error) {
    if (!(error instanceof HttpException)) wake();
    throw error;
  }
  wake();
  return result;
}
