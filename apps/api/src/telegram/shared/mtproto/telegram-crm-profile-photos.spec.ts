import { Api } from 'telegram';
import { TelegramCrmProfilePhotos } from './telegram-crm-profile-photos';

const user = () =>
  ({
    id: 7,
    photo: Object.assign(Object.create(Api.UserProfilePhoto.prototype), {
      photoId: 1,
      dcId: 2,
    }) as Api.UserProfilePhoto,
  }) as unknown as Api.User;

describe('TelegramCrmProfilePhotos failures (task 9889)', () => {
  const failing = () =>
    new TelegramCrmProfilePhotos({
      downloadFile: jest.fn().mockRejectedValue(new Error('FLOOD_WAIT_300')),
    } as never);
  const peer = {} as Api.TypeInputPeer;

  it('keeps an ordinary read quiet', async () => {
    await expect(failing().read(user(), peer)).resolves.toBeUndefined();
  });

  it('reports the Telegram failure to a caller that requires the photo', async () => {
    const photos = failing();
    await expect(photos.require(user(), peer)).rejects.toThrow(
      'FLOOD_WAIT_300',
    );
    await expect(photos.require(user(), peer)).rejects.toThrow(
      'FLOOD_WAIT_300',
    );
  });

  it('treats unreadable bytes as no photo, not as a Telegram failure', async () => {
    const photos = new TelegramCrmProfilePhotos({
      downloadFile: jest.fn().mockResolvedValue(Buffer.from('not an image')),
    } as never);
    await expect(photos.require(user(), peer)).resolves.toBeUndefined();
  });
});
