// deno test supabase/functions/_shared/photo_image_test.ts
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { decode, Image } from 'https://deno.land/x/imagescript@1.2.15/mod.ts';
import { correct, MAX_EDGE, recompress } from './photo_image.ts';

const rgba = (r: number, g: number, b: number) => Image.rgbaToColor(r, g, b, 255);

/** A cream "plate" with a brown "dish" in the middle and a cast "shadow" over the right 40%. */
function plate(size = 128, plateRgb: [number, number, number] = [242, 228, 188]): Image {
  const img = new Image(size, size).fill(rgba(...plateRgb));
  for (let y = size / 4; y < (3 * size) / 4; y++) {
    for (let x = size / 4; x < (3 * size) / 4; x++) img.setPixelAt(x + 1, y + 1, rgba(170, 100, 45));
  }
  for (let y = 1; y <= size; y++) {
    for (let x = Math.round(size * 0.6); x <= size; x++) img.setPixelAt(x, y, rgba(90, 85, 70));
  }
  return img;
}

const pixel = (img: Image, x: number, y: number) => Image.colorToRGBA(img.getPixelAt(x, y));

Deno.test('the plate loses most of its yellow cast', () => {
  const img = plate();
  const [r0, , b0] = pixel(img, 3, 3);
  const info = correct(img);
  const [r1, , b1] = pixel(img, 3, 3);
  assert(info.gains[2] > 1 && info.gains[0] < 1, `gains ${info.gains}`);
  assert(r1 - b1 < (r0 - b0) / 2, `cast ${r0 - b0} → ${r1 - b1}`);
});

Deno.test('a neutral photo keeps neutral greys', () => {
  const img = plate(128, [230, 230, 230]);
  correct(img);
  const [r, g, b] = pixel(img, 3, 3);
  assert(Math.max(r, g, b) - Math.min(r, g, b) <= 2, `plate ${r},${g},${b}`);
});

Deno.test('shadows get brighter, highlights stay', () => {
  const img = plate();
  const shadow0 = pixel(img, 120, 5)[1];
  correct(img);
  const shadow1 = pixel(img, 120, 5)[1];
  const plate1 = pixel(img, 3, 3)[1];
  assert(shadow1 > shadow0 + 8, `shadow ${shadow0} → ${shadow1}`);
  assert(plate1 >= 225, `plate ${plate1}`);
});

Deno.test('a large dark area is not crushed to black', () => {
  const img = new Image(128, 128).fill(rgba(60, 60, 60)); // dark tray
  for (let y = 40; y < 90; y++) for (let x = 40; x < 90; x++) img.setPixelAt(x, y, rgba(200, 150, 90));
  correct(img);
  assert(pixel(img, 5, 5)[1] >= 45, `tray ${pixel(img, 5, 5)[1]}`);
});

Deno.test('flat or one-colour images pass through without NaN', () => {
  for (const colour of [rgba(0, 0, 0), rgba(255, 255, 255), rgba(128, 128, 128)]) {
    const img = new Image(64, 64).fill(colour);
    const info = correct(img);
    assert([...info.gains, info.lo, info.hi].every(Number.isFinite));
    const [r, g, b, a] = pixel(img, 10, 10);
    assert([r, g, b].every((v) => v >= 0 && v <= 255));
    assertEquals(a, 255);
  }
});

Deno.test('recompress caps the long edge and returns a decodable JPEG', async () => {
  const big = plate(1600);
  const out = await recompress(await big.encodeJPEG(90));
  assert(out);
  assertEquals([out.width, out.height], [MAX_EDGE, MAX_EDGE]);
  const back = await decode(out.jpeg);
  assert(back instanceof Image);
  assertEquals(back.width, MAX_EDGE);
});
