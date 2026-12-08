import { AppError } from '../../lib/errors.js';

export type ImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

export interface CleanImage {
  mime: ImageMime;
  data: Buffer;
}

/** Tamaño máximo de una foto (el navegador la reduce antes a 1280 px). */
export const MAX_IMAGE_BYTES = 1024 * 1024;

const invalidImage = () =>
  new AppError(400, 'INVALID_IMAGE', 'La foto debe ser JPEG, PNG o WebP y no estar dañada');

/**
 * Comprueba el formato por el contenido (nunca por la extensión ni por la cabecera
 * `Content-Type`) y devuelve la imagen sin metadatos: ni GPS, ni modelo del móvil, ni fecha,
 * ni comentarios. Cualquier fichero mal formado se rechaza entero.
 */
export function cleanImage(input: Buffer): CleanImage {
  if (input.length === 0 || input.length > MAX_IMAGE_BYTES) throw invalidImage();
  if (input[0] === 0xff && input[1] === 0xd8) return { mime: 'image/jpeg', data: cleanJpeg(input) };
  if (input.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return { mime: 'image/png', data: cleanPng(input) };
  }
  if (input.toString('latin1', 0, 4) === 'RIFF' && input.toString('latin1', 8, 12) === 'WEBP') {
    return { mime: 'image/webp', data: cleanWebp(input) };
  }
  throw invalidImage();
}

// JPEG: segmentos `FF xx` con longitud. Hasta el inicio de los datos de imagen (SOS) se
// copian solo los segmentos que describen la imagen; APP1-APP15 (EXIF, XMP, ICC, Photoshop)
// y COM (comentarios) se quitan. Después de SOS va la imagen comprimida, que se copia tal cual.
const JPEG_SOS = 0xda;
const isJpegMetadata = (marker: number) => (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;

function cleanJpeg(input: Buffer): Buffer {
  const parts: Buffer[] = [input.subarray(0, 2)];
  let pos = 2;
  for (;;) {
    if (pos + 4 > input.length || input[pos] !== 0xff) throw invalidImage();
    const marker = input.readUInt8(pos + 1);
    const length = input.readUInt16BE(pos + 2);
    const end = pos + 2 + length;
    if (length < 2 || end > input.length) throw invalidImage();
    if (marker === JPEG_SOS) {
      parts.push(input.subarray(pos));
      return Buffer.concat(parts);
    }
    if (!isJpegMetadata(marker)) parts.push(input.subarray(pos, end));
    pos = end;
  }
}

// PNG: firma y bloques `longitud, tipo, datos, CRC`. Solo se conservan los bloques que
// hacen falta para pintar la imagen; los de texto, fecha, EXIF y cualquier otro se quitan.
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_KEEP = new Set([
  'IHDR',
  'PLTE',
  'IDAT',
  'IEND',
  'tRNS',
  'gAMA',
  'cHRM',
  'sRGB',
  'sBIT',
  'bKGD',
  'pHYs',
]);

function cleanPng(input: Buffer): Buffer {
  const parts: Buffer[] = [PNG_SIGNATURE];
  let pos = PNG_SIGNATURE.length;
  let first = true;
  for (;;) {
    if (pos + 12 > input.length) throw invalidImage();
    const length = input.readUInt32BE(pos);
    const type = input.toString('latin1', pos + 4, pos + 8);
    const end = pos + 12 + length;
    if (end > input.length || (first && type !== 'IHDR')) throw invalidImage();
    first = false;
    if (PNG_KEEP.has(type)) parts.push(input.subarray(pos, end));
    if (type === 'IEND') return Buffer.concat(parts);
    pos = end;
  }
}

// WebP: contenedor RIFF con bloques `tipo, tamaño (LE), datos` alineados a 2 bytes. Se
// quitan EXIF, XMP e ICCP, se borran sus marcas en VP8X y se recalcula el tamaño del RIFF.
const WEBP_DROP = new Set(['EXIF', 'XMP ', 'ICCP']);
const VP8X_METADATA_FLAGS = 0x20 | 0x08 | 0x04; // ICC, EXIF y XMP

function cleanWebp(input: Buffer): Buffer {
  const riffEnd = 8 + input.readUInt32LE(4);
  if (riffEnd > input.length || riffEnd < 12) throw invalidImage();
  const chunks: Buffer[] = [];
  let pos = 12;
  while (pos < riffEnd) {
    if (pos + 8 > riffEnd) throw invalidImage();
    const type = input.toString('latin1', pos, pos + 4);
    const size = input.readUInt32LE(pos + 4);
    const end = pos + 8 + size + (size % 2);
    if (end > riffEnd) throw invalidImage();
    if (!WEBP_DROP.has(type)) {
      const chunk = Buffer.from(input.subarray(pos, end));
      if (type === 'VP8X' && size > 0) chunk[8] = chunk.readUInt8(8) & ~VP8X_METADATA_FLAGS;
      chunks.push(chunk);
    }
    pos = end;
  }
  if (chunks.length === 0) throw invalidImage();
  const body = Buffer.concat(chunks);
  const header = Buffer.from('RIFF0000WEBP', 'latin1');
  header.writeUInt32LE(4 + body.length, 4);
  return Buffer.concat([header, body]);
}
