import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException } from '@nestjs/common';
import { assertImageUpload, detectImageBySignature } from './image-signature';

const fixture = (name: string) =>
  readFileSync(join(__dirname, '__fixtures__', name));
const png = fixture('pixel.png');
const jpeg = fixture('pixel.jpg');
const webp = fixture('pixel.webp');
const gif = Buffer.from('GIF89a\u0001\u0000');

describe('image signature validation', () => {
  it.each([
    [png, 'image/png', 'png'],
    [jpeg, 'image/jpeg', 'jpg'],
    [webp, 'image/webp', 'webp'],
    [gif, 'image/gif', 'gif'],
  ])('detects real images and assigns server type', (buf, mime, ext) => {
    expect(detectImageBySignature(buf)).toEqual({ mime, extension: ext });
  });

  it('rejects HTML and SVG content regardless of claimed MIME or name', () => {
    for (const body of [
      '<html><script>alert(1)</script></html>',
      '<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>',
      '<?xml version="1.0"?><svg/>',
    ]) {
      expect(() =>
        assertImageUpload(
          { buffer: Buffer.from(body), mimetype: 'image/png' } as never,
          1024,
        ),
      ).toThrow(BadRequestException);
    }
  });

  it('rejects oversized and empty uploads', () => {
    expect(() => assertImageUpload({ buffer: png }, 4)).toThrow(
      BadRequestException,
    );
    expect(() => assertImageUpload({ buffer: Buffer.alloc(0) }, 4)).toThrow(
      BadRequestException,
    );
    expect(() => assertImageUpload(undefined, 4)).toThrow(BadRequestException);
  });
});
