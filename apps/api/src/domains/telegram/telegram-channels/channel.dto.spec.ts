import 'reflect-metadata';
import { BadRequestException, ValidationPipe, type Type } from '@nestjs/common';
import {
  CreateTelegramChannelDto,
  TelegramChannelTimePostDto,
  UpdateTelegramChannelDto,
} from './dto';

const pipe = new ValidationPipe({ whitelist: true, transform: true });
const validate = <T>(metatype: Type<T>, value: object): Promise<T> =>
  pipe.transform(value, { type: 'body', metatype }) as Promise<T>;

describe('channel DTO validation', () => {
  it('requires a title and transforms the subscriber count on creation', async () => {
    await expect(validate(CreateTelegramChannelDto, {})).rejects.toBeInstanceOf(
      BadRequestException,
    );
    const result = await validate(CreateTelegramChannelDto, {
      title: 'Channel',
      currentSubscribersCount: '42',
    });
    expect(result).toBeInstanceOf(CreateTelegramChannelDto);
    expect(result.currentSubscribersCount).toBe(42);
  });

  it('transforms and validates nested posting times and numeric settings', async () => {
    const result = await validate(UpdateTelegramChannelDto, {
      postSyncLimit: '750',
      timePosts: [{ time: '09:30' }],
    });
    expect(result).toBeInstanceOf(UpdateTelegramChannelDto);
    expect(result.postSyncLimit).toBe(750);
    expect(result.timePosts?.[0]).toBeInstanceOf(TelegramChannelTimePostDto);
    await expect(
      validate(UpdateTelegramChannelDto, { timePosts: [{ time: '25:00' }] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      validate(UpdateTelegramChannelDto, { postSyncLimit: '0' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      validate(UpdateTelegramChannelDto, {
        organicBotPublicationNotificationsEnabled: null,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
