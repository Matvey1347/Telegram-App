import 'reflect-metadata';
import { ValidationPipe, type Type } from '@nestjs/common';
import {
  CreatePostGroupDto,
  ImportPostGroupsJobDto,
  PostGroupsQueryDto,
  PublishPostGroupDto,
  ReorderPostGroupDto,
  SchedulePostGroupSequenceDto,
  UpdatePostGroupDto,
} from '../dto';

const pipe = new ValidationPipe({
  transform: true,
  whitelist: true,
  forbidNonWhitelisted: true,
});

const run = (
  metatype: Type<object>,
  value: object,
  type: 'body' | 'query' = 'body',
) => pipe.transform(value, { type, metatype });
const accepts = (metatype: Type<object>, value: object) =>
  expect(run(metatype, value)).resolves.toBeInstanceOf(metatype);
const rejects = (metatype: Type<object>, value: object) =>
  expect(run(metatype, value)).rejects.toBeDefined();

describe('post group DTOs (ValidationPipe)', () => {
  const group = { telegramChannelId: 'c', title: 't' };

  it('requires channel id and title when creating a group', async () => {
    await accepts(CreatePostGroupDto, group);
    await rejects(CreatePostGroupDto, { title: 't' });
    await rejects(CreatePostGroupDto, { ...group, postIds: [1] });
  });

  it('validates nested groups and caps an import at 50', async () => {
    await accepts(ImportPostGroupsJobDto, { groups: [{ title: 't' }] });
    // The channel is the one of the route.
    await rejects(ImportPostGroupsJobDto, { groups: [group] });
    await rejects(ImportPostGroupsJobDto, { groups: [] });
    await rejects(ImportPostGroupsJobDto, {
      groups: Array.from({ length: 51 }, () => ({ title: 't' })),
    });
  });

  it('accepts partial updates and rejects wrong types', async () => {
    await accepts(UpdatePostGroupDto, { archived: true });
    await rejects(UpdatePostGroupDto, { archived: 'yes' });
  });

  it('keeps false archived query flags false', async () => {
    const off = (await run(
      PostGroupsQueryDto,
      { archived: 'false' },
      'query',
    )) as PostGroupsQueryDto;
    expect(off.archived).toBe(false);
    const on = (await run(
      PostGroupsQueryDto,
      { archived: 'true' },
      'query',
    )) as PostGroupsQueryDto;
    expect(on.archived).toBe(true);
  });

  it('validates reorder, publish and schedule-sequence payloads', async () => {
    await accepts(ReorderPostGroupDto, { orderedPostIds: ['a'] });
    await rejects(ReorderPostGroupDto, { orderedPostIds: [1] });
    await accepts(PublishPostGroupDto, { includeFailed: true });
    const seq = { startDate: '2026-12-30', time: '09:30', intervalDays: '2' };
    await accepts(SchedulePostGroupSequenceDto, seq);
    await rejects(SchedulePostGroupSequenceDto, { ...seq, time: '25:00' });
    await rejects(SchedulePostGroupSequenceDto, { ...seq, intervalDays: 0 });
  });
});
