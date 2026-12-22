import 'reflect-metadata';
import { plainToInstance, type ClassConstructor } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  CreatePostGroupDto,
  ImportPostGroupsDto,
  PostGroupsQueryDto,
  PublishPostGroupDto,
  ReorderPostGroupDto,
  SchedulePostGroupSequenceDto,
  UpdatePostGroupDto,
} from '../dto';

const errors = <T extends object>(Dto: ClassConstructor<T>, plain: object) =>
  validateSync(plainToInstance(Dto, plain), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });

describe('post group DTOs', () => {
  it('requires channel id and title when creating a group', () => {
    expect(
      errors(CreatePostGroupDto, { telegramChannelId: 'c', title: 't' }),
    ).toHaveLength(0);
    expect(errors(CreatePostGroupDto, { title: 't' })).not.toHaveLength(0);
    expect(
      errors(CreatePostGroupDto, {
        telegramChannelId: 'c',
        title: 't',
        postIds: [1],
      }),
    ).not.toHaveLength(0);
  });

  it('validates nested groups and caps an import at 50', () => {
    const group = { telegramChannelId: 'c', title: 't' };
    expect(errors(ImportPostGroupsDto, { groups: [group] })).toHaveLength(0);
    expect(
      errors(ImportPostGroupsDto, { groups: [{ title: 't' }] }),
    ).not.toHaveLength(0);
    expect(
      errors(ImportPostGroupsDto, {
        groups: Array.from({ length: 51 }, () => group),
      }),
    ).not.toHaveLength(0);
  });

  it('accepts partial updates and rejects wrong types', () => {
    expect(errors(UpdatePostGroupDto, { archived: true })).toHaveLength(0);
    expect(errors(UpdatePostGroupDto, { archived: 'yes' })).not.toHaveLength(0);
  });

  it('keeps false archived query flags false', () => {
    const query = plainToInstance(PostGroupsQueryDto, { archived: 'false' });
    expect(query.archived).toBe(false);
    expect(
      plainToInstance(PostGroupsQueryDto, { archived: 'true' }).archived,
    ).toBe(true);
  });

  it('validates reorder, publish and schedule-sequence payloads', () => {
    expect(errors(ReorderPostGroupDto, { orderedPostIds: ['a'] })).toHaveLength(
      0,
    );
    expect(
      errors(ReorderPostGroupDto, { orderedPostIds: [1] }),
    ).not.toHaveLength(0);
    expect(errors(PublishPostGroupDto, { includeFailed: true })).toHaveLength(
      0,
    );
    const seq = { startDate: '2026-12-30', time: '09:30', intervalDays: '2' };
    expect(errors(SchedulePostGroupSequenceDto, seq)).toHaveLength(0);
    expect(
      errors(SchedulePostGroupSequenceDto, { ...seq, time: '25:00' }),
    ).not.toHaveLength(0);
    expect(
      errors(SchedulePostGroupSequenceDto, { ...seq, intervalDays: 0 }),
    ).not.toHaveLength(0);
  });
});
