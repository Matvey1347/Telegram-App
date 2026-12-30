import { createHash } from 'node:crypto';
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
  const start = (
    document: object,
    mode?: string,
    command?: string,
    name = 'finance.json',
  ) =>
    controller.startImport(
      request,
      {
        buffer: Buffer.from(JSON.stringify(document)),
        originalname: name,
      } as Express.Multer.File,
      mode,
      command,
    );
  return { controller, imports, start };
}

describe('FinanceImportController import mode', () => {
  it('starts a replacement confirmed for exactly this file', () => {
    const { imports, start } = setup();
    const document = { version: 2, mode: 'REPLACE' };
    const hash = createHash('sha256').update(JSON.stringify(document)).digest('hex');
    const command = `${importId}:${hash}`;
    const { run } = start(document, 'REPLACE', command);
    expect(run).toMatchObject({ mode: 'REPLACE' });
    expect(imports.import).toHaveBeenCalledWith(
      'profile-1',
      document,
      expect.any(Function),
      expect.any(AbortSignal),
      'finance.json',
      command,
    );
  });

  it.each([undefined, `${importId}:${'0'.repeat(64)}`])(
    'refuses a version 2 replacement with command %s',
    (command) => {
      const { imports, start } = setup();
      expect(() => start({ version: 2, mode: 'ADD' }, 'REPLACE', command)).toThrow(
        'Invalid Finance replacement command',
      );
      expect(imports.import).not.toHaveBeenCalled();
    },
  );

  it('rolls back only after the exact confirmation', () => {
    const { controller, imports } = setup();
    expect(() => controller.rollback(request, importId, 'yes')).toThrow('Invalid rollback confirmation');
    expect(imports.rollback).not.toHaveBeenCalled();
    controller.rollback(request, importId, 'ROLLBACK FINANCE IMPORT');
    expect(imports.rollback).toHaveBeenCalledWith('profile-1', importId);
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

  it('keeps a name that is not latin, so the page knows its own file', () => {
    const { imports, start } = setup();
    imports.import.mockReturnValue(new Promise(() => undefined));
    const name = Buffer.from('финансы.json').toString('latin1');
    const { run } = start({ version: 1 }, 'ADD', undefined, name);
    expect(run?.fileName).toBe('финансы.json');
  });

  it('leaves no run behind a refusal and retires the old stream', () => {
    const { controller, start } = setup();
    expect(() => start({ version: 2, mode: 'ADD' }, 'REPLACE')).toThrow();
    expect(controller.currentImport(request)).toEqual({ run: null });
    expect(() => controller.retiredStream()).toThrow(
      expect.objectContaining({ status: 410 }),
    );
  });
});
