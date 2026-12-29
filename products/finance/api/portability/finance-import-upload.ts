import { createHash } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { assertFinanceReplacementAvailable } from '@consumer-finance/api/portability/finance-replacement-pause';

const REPLACEMENT_COMMAND = /^[\da-f-]{36}:[\da-f]{64}$/u;

/** The parser of the upload reads the bytes of the name as latin1, a browser sends UTF-8. */
export const uploadedFileName = (
  file: Pick<Express.Multer.File, 'originalname'>,
) => Buffer.from(file.originalname, 'latin1').toString('utf8');

/** Reads the uploaded file and refuses what can be refused before the import starts. */
export function readFinanceImportUpload(
  file: Pick<Express.Multer.File, 'buffer'> | undefined,
  requestedMode?: string,
  replacementCommand?: string,
): unknown {
  if (!file) throw new BadRequestException('Import file is required');
  let document: unknown;
  try {
    document = JSON.parse(file.buffer.toString('utf8')) as unknown;
  } catch {
    throw new BadRequestException({
      code: 'FINANCE_IMPORT_INVALID_JSON',
      message: 'The import file is not valid JSON',
      path: '$',
    });
  }
  if (requestedMode != null) {
    if (requestedMode !== 'ADD' && requestedMode !== 'REPLACE') {
      throw new BadRequestException({
        code: 'FINANCE_IMPORT_INVALID_MODE',
        message: 'Import mode must be ADD or REPLACE',
        path: 'mode',
      });
    }
    if (!document || typeof document !== 'object' || Array.isArray(document)) {
      throw new BadRequestException('Import document must be an object');
    }
    document = { ...document, mode: requestedMode };
  }
  if (
    document !== null &&
    typeof document === 'object' &&
    'mode' in document &&
    document.mode === 'REPLACE'
  ) {
    assertFinanceReplacementAvailable();
  }
  const replacingV2 =
    document !== null &&
    typeof document === 'object' &&
    'version' in document &&
    document.version === 2 &&
    'mode' in document &&
    document.mode === 'REPLACE';
  if (replacementCommand !== undefined || replacingV2) {
    const fileHash = createHash('sha256').update(file.buffer).digest('hex');
    if (
      requestedMode !== 'REPLACE' ||
      typeof replacementCommand !== 'string' ||
      !REPLACEMENT_COMMAND.test(replacementCommand) ||
      !replacementCommand.endsWith(`:${fileHash}`)
    ) {
      throw new BadRequestException('Invalid Finance replacement command');
    }
  }
  return document;
}
