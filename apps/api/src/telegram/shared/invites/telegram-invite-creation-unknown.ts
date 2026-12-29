import { HttpStatus } from '@nestjs/common';
import { StructuredHttpException } from '../../../common/http/structured-http-error';

export function inviteCreationUnknown(url?: string) {
  return new StructuredHttpException(HttpStatus.CONFLICT, {
    code: 'INVITE_CREATION_UNKNOWN',
    message:
      'The link may have been created. Check the list of links before trying again.',
    ...(url ? { details: { url } } : {}),
  });
}
