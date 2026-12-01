import sharp from 'sharp';

/** Bagian file unggahan multer yang dipakai (multer menyimpan di memori). */
export interface UploadFile {
  buffer: Buffer;
}

export interface ProcessedPhoto {
  main: Buffer;
  thumb: Buffer;
}

/** Sisi terpanjang foto utama & thumbnail (WebP, sesuai API docs). */
const MAIN_SIDE = 1600;
const THUMB_SIDE = 400;
/** Batas piksel masukan — melindungi dari "bom dekompresi". */
const MAX_INPUT_PIXELS = 50_000_000;

/**
 * Foto dari HP (JPEG/PNG/WebP) → WebP utama + thumbnail. Orientasi diterapkan dan metadata (EXIF/GPS) dibuang
 * (perilaku bawaan sharp). null bila bukan gambar yang sah.
 */
export async function processPhoto(input: Buffer): Promise<ProcessedPhoto | null> {
  try {
    const base = sharp(input, { failOn: 'error', limitInputPixels: MAX_INPUT_PIXELS }).rotate();
    const meta = await base.metadata();
    if (!['jpeg', 'png', 'webp'].includes(meta.format)) return null;
    const [main, thumb] = await Promise.all([
      base.clone().resize({ width: MAIN_SIDE, height: MAIN_SIDE, fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer(),
      base.clone().resize({ width: THUMB_SIDE, height: THUMB_SIDE, fit: 'inside', withoutEnlargement: true }).webp({ quality: 70 }).toBuffer(),
    ]);
    return { main, thumb };
  } catch {
    return null;
  }
}
