import { HttpStatus } from '@nestjs/common';
import { StructuredHttpException } from '../../../common/http/structured-http-error';

/** A refusal that names the job standing in the way, when there is one. */
export function conflict(
  code: string,
  message: string,
  jobId?: string,
  status = HttpStatus.CONFLICT,
) {
  return new StructuredHttpException(status, {
    code,
    message,
    ...(jobId ? { details: { jobId } } : {}),
  });
}
