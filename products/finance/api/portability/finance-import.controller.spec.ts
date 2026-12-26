import type { Response } from 'express';
import type { FinanceImportRequest } from '@consumer-finance/api/portability/finance-consumer-auth.guard';
import { FinanceImportController } from '@consumer-finance/api/portability/finance-import.controller';

const request = {
  financeConsumerSession: { profileId: 'profile-1' },
} as FinanceImportRequest;
const importId = '11111111-1111-4111-8111-111111111111';

function setup() {
  const imports = {
    import: jest.fn(),
    rollback: jest.fn(),
    history: jest.fn(),
  };
  const streams = {
    stream: (
      _response: Response,
      input: {
        action: (progress: jest.Mock, signal: AbortSignal) => Promise<unknown>;
      },
    ) => input.action(jest.fn(), new AbortController().signal),
  };
  const controller = new FinanceImportController(
    imports as never,
    streams as never,
  );
  const upload = (document: object, mode?: string, command?: string) =>
    controller.streamImport(
      request,
      {} as Response,
      {
        buffer: Buffer.from(JSON.stringify(document)),
        originalname: 'finance.json',
      } as Express.Multer.File,
      mode,
      command,
    );
  return { controller, imports, upload };
}

const paused = { response: { code: 'FINANCE_REPLACEMENT_PAUSED' } };

describe('FinanceImportController replacement pause', () => {
  it.each([
    ['requested mode, version 1', { version: 1, mode: 'ADD' }, 'REPLACE'],
    ['requested mode, version 2', { version: 2, mode: 'READ_ONLY' }, 'REPLACE'],
    [
      'mode inside a version 1 file',
      { version: 1, mode: 'REPLACE' },
      undefined,
    ],
    [
      'mode inside a version 2 file',
      { version: 2, mode: 'REPLACE' },
      undefined,
    ],
  ])('refuses %s before the import starts', async (_name, document, mode) => {
    const { imports, upload } = setup();
    await expect(upload(document, mode)).rejects.toMatchObject(paused);
    expect(imports.import).not.toHaveBeenCalled();
  });

  it('refuses a confirmed rollback before the import service is called', () => {
    const { controller, imports } = setup();
    expect(() =>
      controller.rollback(request, importId, 'ROLLBACK FINANCE IMPORT'),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining(paused.response) as object,
      }),
    );
    expect(imports.rollback).not.toHaveBeenCalled();
  });

  it('still adds records, including a file saved for replacement', async () => {
    const { imports, upload } = setup();
    await upload({ version: 1, mode: 'REPLACE' }, 'ADD');
    expect(imports.import).toHaveBeenCalledWith(
      'profile-1',
      { version: 1, mode: 'ADD' },
      expect.any(Function),
      expect.any(AbortSignal),
      'finance.json',
      undefined,
    );
  });
});
