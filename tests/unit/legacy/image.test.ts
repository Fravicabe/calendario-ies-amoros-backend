import { describe, expect, it } from 'vitest';
import { AppError } from '../../../src/lib/errors.js';
import { cleanImage, MAX_IMAGE_BYTES } from '../../../src/modules/legacy/image.js';

// Ficheros inventados con la estructura justa de cada formato y metadatos con «GPS».
const ascii = (text: string) => Buffer.from(text, 'latin1');

function jpegSegment(marker: number, payload: Buffer): Buffer {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

const APP0 = jpegSegment(0xe0, ascii('JFIF\0\x01\x01'));
const EXIF = jpegSegment(0xe1, ascii('Exif\0\0GPS 38.63N 0.86W iPhone'));
const XMP = jpegSegment(0xe1, ascii('http://ns.adobe.com/xap/1.0/\0<x>GPS</x>'));
const COMMENT = jpegSegment(0xfe, ascii('GPS comentario'));
const DQT = jpegSegment(0xdb, Buffer.alloc(65, 1));
const SCAN = Buffer.concat([
  jpegSegment(0xda, Buffer.alloc(10, 2)),
  Buffer.alloc(40, 7),
  ascii('\xff\xd9'),
]);
const jpeg = (...segments: Buffer[]) => Buffer.concat([Buffer.from([0xff, 0xd8]), ...segments]);

function pngChunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, data, Buffer.alloc(4, 9)]);
}
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const IHDR = pngChunk('IHDR', Buffer.alloc(13, 1));
const IDAT = pngChunk('IDAT', Buffer.alloc(30, 3));
const IEND = pngChunk('IEND', Buffer.alloc(0));

function webpChunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.write(type, 0, 'latin1');
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, Buffer.alloc(data.length % 2)]);
}
function webp(...chunks: Buffer[]): Buffer {
  const body = Buffer.concat(chunks);
  const head = ascii('RIFF0000WEBP');
  head.writeUInt32LE(4 + body.length, 4);
  return Buffer.concat([head, body]);
}

const rejects = (data: Buffer) => {
  expect(() => cleanImage(data)).toThrow(AppError);
  try {
    cleanImage(data);
  } catch (error) {
    expect((error as AppError).code).toBe('INVALID_IMAGE');
  }
};

describe('fotos sin metadatos (L1)', () => {
  it('JPEG: quita EXIF, XMP y comentarios, y conserva la imagen', () => {
    const { mime, data } = cleanImage(jpeg(APP0, EXIF, XMP, COMMENT, DQT, SCAN));
    expect(mime).toBe('image/jpeg');
    expect(data).toEqual(jpeg(APP0, DQT, SCAN));
    expect(data.includes(ascii('GPS'))).toBe(false);
  });

  it('PNG: solo quedan los bloques que pintan la imagen', () => {
    const text = pngChunk('tEXt', ascii('Location\0GPS 38.63N'));
    const exif = pngChunk('eXIf', ascii('GPS'));
    const time = pngChunk('tIME', Buffer.alloc(7));
    const srgb = pngChunk('sRGB', Buffer.alloc(1));
    const input = Buffer.concat([PNG_SIGNATURE, IHDR, text, srgb, exif, IDAT, time, IEND]);
    const { mime, data } = cleanImage(input);
    expect(mime).toBe('image/png');
    expect(data).toEqual(Buffer.concat([PNG_SIGNATURE, IHDR, srgb, IDAT, IEND]));
  });

  it('WebP: quita EXIF, XMP e ICC, borra sus marcas y recalcula el tamaño', () => {
    const vp8x = Buffer.alloc(10);
    vp8x[0] = 0x2c | 0x10; // ICC, EXIF, XMP y transparencia
    const image = webpChunk('VP8 ', Buffer.alloc(21, 5));
    const input = webp(
      webpChunk('VP8X', vp8x),
      webpChunk('ICCP', ascii('perfil')),
      image,
      webpChunk('EXIF', ascii('GPS 38.63N')),
      webpChunk('XMP ', ascii('<x>GPS</x>')),
    );
    const { mime, data } = cleanImage(input);
    expect(mime).toBe('image/webp');
    const cleanVp8x = Buffer.from(vp8x);
    cleanVp8x[0] = 0x10;
    expect(data).toEqual(webp(webpChunk('VP8X', cleanVp8x), image));
    expect(data.includes(ascii('GPS'))).toBe(false);
  });

  it('rechaza otros formatos, ficheros vacíos o demasiado grandes', () => {
    rejects(Buffer.alloc(0));
    rejects(ascii('GIF89a......'));
    rejects(ascii('<svg xmlns="http://www.w3.org/2000/svg"/>'));
    rejects(Buffer.concat([jpeg(APP0, DQT, SCAN), Buffer.alloc(MAX_IMAGE_BYTES)]));
  });

  it('rechaza ficheros dañados', () => {
    // JPEG sin datos de imagen, con un segmento roto o con basura entre segmentos.
    rejects(jpeg(APP0, DQT));
    rejects(jpeg(Buffer.from([0xff, 0xe0, 0x00, 0x01]), SCAN));
    rejects(jpeg(APP0, Buffer.from([0x00, 0x11, 0x22, 0x33]), SCAN));
    rejects(jpeg(Buffer.from([0xff, 0xe0, 0x10, 0x00]), SCAN));
    // PNG que no empieza por IHDR, cortado o sin IEND.
    rejects(Buffer.concat([PNG_SIGNATURE, IDAT, IHDR, IEND]));
    rejects(Buffer.concat([PNG_SIGNATURE, IHDR, IDAT.subarray(0, 20)]));
    rejects(Buffer.concat([PNG_SIGNATURE, IHDR, IDAT]));
    // WebP con tamaños falsos o sin imagen.
    const bad = webp(webpChunk('VP8 ', Buffer.alloc(8)));
    bad.writeUInt32LE(9999, 4);
    rejects(bad);
    const tooShort = ascii('RIFF\x02\0\0\0WEBP');
    rejects(tooShort);
    const chunkTooLong = webp(webpChunk('VP8 ', Buffer.alloc(8)));
    chunkTooLong.writeUInt32LE(500, 16);
    rejects(chunkTooLong);
    rejects(webp(Buffer.from('VP8 ', 'latin1')));
    rejects(webp(webpChunk('EXIF', ascii('GPS'))));
  });
});
