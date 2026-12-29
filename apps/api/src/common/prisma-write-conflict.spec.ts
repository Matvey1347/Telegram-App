import { Prisma } from '@prisma/client';
import { isPrismaWriteConflict } from './prisma-write-conflict';

it('recognizes transaction conflicts both in Prisma and at driver commit', () => {
  expect(
    isPrismaWriteConflict(
      new Prisma.PrismaClientKnownRequestError('Conflict', {
        code: 'P2034',
        clientVersion: 'test',
      }),
    ),
  ).toBe(true);
  expect(
    isPrismaWriteConflict({ cause: { kind: 'TransactionWriteConflict' } }),
  ).toBe(true);
  expect(isPrismaWriteConflict({ cause: { originalCode: '40P01' } })).toBe(
    true,
  );
  expect(isPrismaWriteConflict(new Error('Other failure'))).toBe(false);
});
