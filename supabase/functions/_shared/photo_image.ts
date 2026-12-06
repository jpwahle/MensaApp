// Re-encodes an uploaded meal photo before it is checked and stored.
//
// The app already sends a small JPEG, but the server can't trust that: this
// decodes whatever arrived (which also proves it's an image), scales the long
// edge down to MAX_EDGE, applies a mild automatic correction (see [correct])
// and writes a fresh JPEG. The re-encode drops every metadata block, so no
// EXIF location or device info ever reaches the bucket.

import { decode, Image } from 'https://deno.land/x/imagescript@1.2.15/mod.ts';

/** Long edge of stored photos: the app captures 1024 px and the generated images are 1024 px too. */
export const MAX_EDGE = 1024;
export const JPEG_QUALITY = 82;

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
  correct(img);
  const jpeg = await img.encodeJPEG(JPEG_QUALITY);
  return { jpeg, width: img.width, height: img.height };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const MAX_BLACK_POINT = 24;
const MIN_WHITE_POINT = 216;
const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Strength of each step; the defaults were tuned on real canteen photos. */
export interface Correction {
  /** Share of the colour cast removed (0 = none, 1 = all). */
  whiteBalance: number;
  /** Lift of dark tones in the global curve. */
  shadows: number;
  /** Neighbourhood brightness below which a pixel gets lifted (0–1). */
  liftPivot: number;
  /** How strongly dark neighbourhoods are lifted, and the most they can be. */
  liftStrength: number;
  maxLift: number;
  /** Saturation multiplier. */
  saturation: number;
}

export const DEFAULT_CORRECTION: Correction = {
  whiteBalance: 0.8,
  shadows: 0.25,
  liftPivot: 0.6,
  liftStrength: 0.45,
  maxLift: 1.45,
  saturation: 1.04,
};

/** What [correct] did, for tests and logs. */
export interface CorrectionInfo {
  gains: [number, number, number];
  lo: number;
  hi: number;
}

/**
 * A mild automatic correction for phone photos of food, in place. Guests
 * shoot in canteen light or sun, which leaves a yellow cast, flat contrast
 * and hard shadows; next to the evenly lit generated images that looks drab.
 *
 * 1. White balance: the brightest low-colour pixels are almost always the
 *    plate or tray, so their average should be grey. Gains are capped, and
 *    only part of the cast is removed.
 * 2. Levels: stretch the 0.5th–99.5th luminance percentiles to the full
 *    range, with the black point at most 24 and the white point at least
 *    216, and the same map for all channels (keeps hues).
 * 3. A gentle curve that lifts dark tones.
 * 4. Local lift: pixels in a dark neighbourhood (cast shadows) are
 *    brightened, using a coarse, blurred brightness map.
 * 5. A slight saturation boost.
 *
 * Nothing is added or removed from the picture; it stays a real photo.
 */
export function correct(img: Image, c: Correction = DEFAULT_CORRECTION): CorrectionInfo {
  const px = img.bitmap; // RGBA
  const n = px.length / 4;
  const w = img.width, h = img.height;

  const percentile = (hist: Uint32Array, p: number) => {
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= p * n) return v;
    }
    return 255;
  };

  // 1. White balance from the brightest ~6% of low-colour, unclipped pixels.
  const hist = new Uint32Array(256);
  for (let i = 0; i < px.length; i += 4) hist[Math.round(luma(px[i], px[i + 1], px[i + 2]))]++;
  const brightCut = percentile(hist, 0.94);
  let r = 0, g = 0, b = 0, white = 0;
  for (let i = 0; i < px.length; i += 4) {
    const R = px[i], G = px[i + 1], B = px[i + 2];
    const y = luma(R, G, B);
    if (y < brightCut || y > 252) continue; // clipped pixels say nothing about the cast
    if (Math.max(R, G, B) - Math.min(R, G, B) > 70) continue;
    r += R; g += G; b += B; white++;
  }
  let gains: [number, number, number] = [1, 1, 1];
  if (white > n * 0.01 && r > 0 && g > 0 && b > 0) {
    const t = (r + g + b) / 3;
    const k = (ch: number) => 1 + c.whiteBalance * (clamp(t / ch, 0.8, 1.25) - 1);
    gains = [k(r), k(g), k(b)];
  }

  // 2. Levels on the white-balanced luminance.
  const hist2 = new Uint32Array(256);
  for (let i = 0; i < px.length; i += 4) {
    const y = luma(px[i] * gains[0], px[i + 1] * gains[1], px[i + 2] * gains[2]);
    hist2[clamp(Math.round(y), 0, 255)]++;
  }
  // The points move only a little, so a big dark tray or a pale dish isn't
  // pushed to black or white: at most a 1.33× stretch.
  const lo = Math.min(percentile(hist2, 0.005), MAX_BLACK_POINT);
  const hi = Math.max(percentile(hist2, 0.995), MIN_WHITE_POINT);

  // 3. One lookup table per channel: gain → levels → shadow curve.
  const luts = gains.map((k) => {
    const lut = new Float32Array(256);
    for (let v = 0; v < 256; v++) {
      const x = clamp((v * k - lo) / (hi - lo), 0, 1);
      lut[v] = 255 * (x + c.shadows * x * (1 - x) * (1 - x));
    }
    return lut;
  });

  // 4. Brightness map: mean per 16 px cell, box-blurred three times (radius 2 cells).
  const cell = 16;
  const gw = Math.ceil(w / cell), gh = Math.ceil(h / cell);
  let grid = new Float32Array(gw * gh);
  const count = new Float32Array(gw * gh);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const k = ((y / cell) | 0) * gw + ((x / cell) | 0);
      grid[k] += luma(luts[0][px[i]], luts[1][px[i + 1]], luts[2][px[i + 2]]) / 255;
      count[k]++;
    }
  }
  for (let k = 0; k < grid.length; k++) grid[k] /= count[k];
  for (let pass = 0; pass < 3; pass++) {
    const next = new Float32Array(grid.length);
    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++) {
        let sum = 0, cells = 0;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const x2 = gx + dx, y2 = gy + dy;
            if (x2 < 0 || y2 < 0 || x2 >= gw || y2 >= gh) continue;
            sum += grid[y2 * gw + x2];
            cells++;
          }
        }
        next[gy * gw + gx] = sum / cells;
      }
    }
    grid = next;
  }
  const neighbourhood = (x: number, y: number) => {
    const fx = clamp(x / cell - 0.5, 0, gw - 1), fy = clamp(y / cell - 0.5, 0, gh - 1);
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const x1 = Math.min(x0 + 1, gw - 1), y1 = Math.min(y0 + 1, gh - 1);
    const ax = fx - x0, ay = fy - y0;
    return (grid[y0 * gw + x0] * (1 - ax) + grid[y0 * gw + x1] * ax) * (1 - ay) +
      (grid[y1 * gw + x0] * (1 - ax) + grid[y1 * gw + x1] * ax) * ay;
  };

  // 5. Apply everything, with the saturation boost.
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const l = neighbourhood(x, y);
      const lift = l < c.liftPivot ? Math.min(c.maxLift, Math.pow(c.liftPivot / Math.max(l, 0.05), c.liftStrength)) : 1;
      const R = luts[0][px[i]] * lift, G = luts[1][px[i + 1]] * lift, B = luts[2][px[i + 2]] * lift;
      const yl = luma(R, G, B);
      px[i] = yl + (R - yl) * c.saturation; // Uint8ClampedArray rounds and clamps
      px[i + 1] = yl + (G - yl) * c.saturation;
      px[i + 2] = yl + (B - yl) * c.saturation;
    }
  }
  return { gains, lo, hi };
}

export function toBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}
