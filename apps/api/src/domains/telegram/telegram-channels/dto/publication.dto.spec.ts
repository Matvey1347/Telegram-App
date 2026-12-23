import 'reflect-metadata';
import { ValidationPipe, type Type } from '@nestjs/common';
import {
  PublishTelegramManagedPostDto,
  ReturnTelegramManagedPostToDraftDto,
  ScheduleTelegramManagedPostDto,
} from '../dto';

const pipe = new ValidationPipe({
  transform: true,
  whitelist: true,
  forbidNonWhitelisted: true,
});

const run = (metatype: Type<object>, value: object) =>
  pipe.transform(value, { type: 'body', metatype });
const accepts = (metatype: Type<object>, value: object) =>
  expect(run(metatype, value)).resolves.toBeInstanceOf(metatype);
const rejects = (metatype: Type<object>, value: object) =>
  expect(run(metatype, value)).rejects.toBeDefined();

describe('publication DTOs (ValidationPipe)', () => {
  const scheduled = { scheduledAt: '2027-01-10T09:10:00Z' };
  const modes = ['IMAGES_THEN_TEXT', 'CAPTION_THEN_TEXT'];

  it('requires a date to schedule and refuses unknown fields', async () => {
    await accepts(ScheduleTelegramManagedPostDto, scheduled);
    await rejects(ScheduleTelegramManagedPostDto, {});
    await rejects(ScheduleTelegramManagedPostDto, { scheduledAt: 'soon' });
    await rejects(ScheduleTelegramManagedPostDto, { ...scheduled, extra: 1 });
    await rejects(ScheduleTelegramManagedPostDto, {
      ...scheduled,
      publicationSlotId: 1,
    });
  });

  it('requires a zoned revision for a bot-only schedule', async () => {
    const botOnly = { ...scheduled, botOnly: true };
    await rejects(ScheduleTelegramManagedPostDto, botOnly);
    await accepts(ScheduleTelegramManagedPostDto, {
      ...botOnly,
      expectedUpdatedAt: '2026-12-21T17:15:00+02:00',
    });
    await rejects(ScheduleTelegramManagedPostDto, {
      ...scheduled,
      expectedUpdatedAt: '2026-12-21T17:15:00',
    });
  });

  it('accepts only known long text modes', async () => {
    await accepts(PublishTelegramManagedPostDto, {});
    for (const longTextMode of modes) {
      await accepts(PublishTelegramManagedPostDto, { longTextMode });
      await accepts(ScheduleTelegramManagedPostDto, {
        ...scheduled,
        longTextMode,
      });
    }
    await rejects(PublishTelegramManagedPostDto, { longTextMode: 'OTHER' });
    await rejects(ScheduleTelegramManagedPostDto, {
      ...scheduled,
      longTextMode: 'OTHER',
    });
  });

  it('keeps the return-to-draft guard optional and boolean', async () => {
    await accepts(ReturnTelegramManagedPostToDraftDto, {});
    await accepts(ReturnTelegramManagedPostToDraftDto, { onlyIfMissing: true });
    await rejects(ReturnTelegramManagedPostToDraftDto, {
      onlyIfMissing: 'true',
    });
  });
});
