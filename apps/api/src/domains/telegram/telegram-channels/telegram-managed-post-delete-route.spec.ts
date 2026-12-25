import { TelegramChannelsController } from './telegram-channels.controller';

it.each([
  ['true', true],
  [undefined, false],
])(
  'passes onlyUnpublished=%s on to the deletion',
  async (query, onlyUnpublished) => {
    const deleteManagedPost = jest.fn();
    // Only the two collaborators of this route: the constructor needs far more.
    const controller: unknown = Object.create(
      TelegramChannelsController.prototype,
    );
    Object.assign(controller as object, {
      authorization: { require: jest.fn() },
      service: { deleteManagedPost },
    });
    await (controller as TelegramChannelsController).deleteManagedPost(
      { sub: 'u1' } as never,
      'c1',
      'p1',
      query,
    );
    expect(deleteManagedPost).toHaveBeenCalledWith('u1', 'c1', 'p1', {
      onlyUnpublished,
    });
  },
);
