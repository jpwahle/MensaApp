// Re-encodes an uploaded meal photo before it is checked and stored.
//
// The app already sends a small JPEG, but the server can't trust that: this
// decodes whatever arrived (which also proves it's an image), scales the long
// edge down to MAX_EDGE and writes a fresh JPEG. The re-encode drops every
// metadata block, so no EXIF location or device info ever reaches the bucket.

import { decode, Image } from 'https://deno.land/x/imagescript@1.2.15/mod.ts';

/** Long edge of stored photos. The detail hero is the largest place they're shown. */
export const MAX_EDGE = 800;
export const JPEG_QUALITY = 78;

export interface Recompressed {
  jpeg: Uint8Array;
  width: number;
  height: number;
}

/** null when the bytes aren't a decodable still image. */
export async function recompress(bytes: Uint8Array): Promise<Recompressed | null> {
  let img: Image;
  try {
    const decoded = await decode(bytes);
    if (!(decoded instanceof Image)) return null; // GIF and friends decode to a frame list
    img = decoded;
  } catch {
    return null;
  }
  if (img.width < 64 || img.height < 64) return null;
  if (img.width >= img.height && img.width > MAX_EDGE) img.resize(MAX_EDGE, Image.RESIZE_AUTO);
  else if (img.height > img.width && img.height > MAX_EDGE) img.resize(Image.RESIZE_AUTO, MAX_EDGE);
  const jpeg = await img.encodeJPEG(JPEG_QUALITY);
  return { jpeg, width: img.width, height: img.height };
}

export function toBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}
