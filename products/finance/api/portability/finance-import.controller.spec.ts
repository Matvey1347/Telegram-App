import type { FinanceImportRequest } from '@consumer-finance/api/portability/finance-consumer-auth.guard';
import { FinanceImportRunsService } from '@consumer-finance/api/portability/finance-import-runs.service';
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
  const controller = new FinanceImportController(
    imports as never,
    new FinanceImportRunsService(),
  );
  const start = (document: object, mode?: string, command?: string) =>
    controller.startImport(
      request,
      {
        buffer: Buffer.from(JSON.stringify(document)),
        originalname: 'finance.json',
      } as Express.Multer.File,
      mode,
      command,
    );
  return { controller, imports, start };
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
  ])('refuses %s before the import starts', (_name, document, mode) => {
    const { imports, start } = setup();
    expect(() => start(document, mode)).toThrow(
      expect.objectContaining({
        response: expect.objectContaining(paused.response) as object,
      }),
    );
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

  it('still adds records, including a file saved for replacement', () => {
    const { imports, start } = setup();
    start({ version: 1, mode: 'REPLACE' }, 'ADD');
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

describe('FinanceImportController import run', () => {
  it('answers before the import ends and lets a page that comes back read it', async () => {
    const { controller, imports, start } = setup();
    let finish!: (result: { importId: string }) => void;
    imports.import.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const { run } = start({ version: 1, mode: 'REPLACE' }, 'ADD');
    expect(run).toMatchObject({
      state: 'RUNNING',
      mode: 'ADD',
      fileName: 'finance.json',
    });
    expect(controller.currentImport(request).run).toMatchObject({
      id: run?.id,
      state: 'RUNNING',
    });

    finish({ importId });
    await new Promise(setImmediate);
    expect(controller.currentImport(request).run).toMatchObject({
      id: run?.id,
      state: 'SUCCEEDED',
      result: { importId },
    });
  });

  it('leaves no run behind a refusal and retires the old stream', () => {
    const { controller, start } = setup();
    expect(() => start({ version: 1, mode: 'ADD' }, 'REPLACE')).toThrow();
    expect(controller.currentImport(request)).toEqual({ run: null });
    expect(() => controller.retiredStream()).toThrow(
      expect.objectContaining({ status: 410 }),
    );
  });
});
