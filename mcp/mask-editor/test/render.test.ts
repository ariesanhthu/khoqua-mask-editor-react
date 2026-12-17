import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { clampCrop, cropAround, hslToHex, renderView } from '../src/render.ts';
import { rect } from './fixtures.ts';
import { whiteImage } from './fake-app.ts';

async function pixel(jpeg: Buffer, x: number, y: number) {
  const { data, info } = await sharp(jpeg).raw().toBuffer({ resolveWithObject: true });
  const offset = (y * info.width + x) * info.channels;
  return [data[offset], data[offset + 1], data[offset + 2]];
}
const isWhite = ([r, g, b]: number[]) => r > 235 && g > 235 && b > 235;

test('crop helpers clamp into the image and pad around a bbox', () => {
  assert.deepEqual(cropAround([10, 10, 60, 60], 40, { width: 200, height: 100 }), [0, 0, 100, 100]);
  assert.deepEqual(clampCrop([-5.5, 2.2, 300, 50.1], { width: 200, height: 100 }), [0, 2, 200, 51]);
});

test('hslToHex converts labelColor output', () => {
  assert.equal(hslToHex('hsl(0, 100%, 50%)'), '#ff0000');
  assert.equal(hslToHex('hsl(240, 100%, 50%)'), '#0000ff');
});

test('mask_view render: crop is resized to max_side and returned as JPEG of the expected size', async () => {
  const image = await whiteImage(400, 200);
  const polygon = rect('a', 'r1', 50, 50, 150, 150);
  const result = await renderView({
    image, size: { width: 400, height: 200 }, crop: [40, 40, 240, 140], maxSide: 512, style: 'fill', showLabels: true,
    items: [{ polygon, tag: '#1' }],
  });
  const meta = await sharp(result.jpeg).metadata();
  assert.equal(meta.format, 'jpeg');
  assert.deepEqual([meta.width, meta.height], [512, 256]);
  assert.deepEqual([result.width, result.height, result.scale], [512, 256, 2.56]);
  assert.deepEqual(result.crop, [40, 40, 240, 140]);
  assert.equal(result.drawn.length, 1);
});

test('fill style tints the interior; outline style leaves it white but draws the edge', async () => {
  const image = await whiteImage(100, 100);
  const polygon = rect('a', 'r1', 20, 20, 80, 80);
  const base = { image, size: { width: 100, height: 100 }, crop: [0, 0, 100, 100] as [number, number, number, number], maxSide: 200, showLabels: false, items: [{ polygon }] };
  const fill = await renderView({ ...base, style: 'fill' });
  const outline = await renderView({ ...base, style: 'outline' });
  assert.equal(fill.scale, 2);
  assert.equal(isWhite(await pixel(fill.jpeg, 70, 70)), false, 'fill tints the inside');
  assert.equal(isWhite(await pixel(outline.jpeg, 70, 70)), true, 'outline keeps the inside');
  assert.equal(isWhite(await pixel(outline.jpeg, 100, 40)), false, 'outline draws the top edge (y = 20 → 40)');
  assert.equal(isWhite(await pixel(fill.jpeg, 10, 10)), true, 'outside stays white');
});

test('polygons outside the crop are not drawn; small crops are upscaled at most 4×', async () => {
  const image = await whiteImage(100, 100);
  const result = await renderView({
    image, size: { width: 100, height: 100 }, crop: [0, 0, 20, 10], maxSide: 1024, style: 'fill', showLabels: true,
    items: [{ polygon: rect('far', 'r1', 50, 50, 60, 60) }],
  });
  assert.equal(result.drawn.length, 0);
  assert.deepEqual([result.width, result.height, result.scale], [80, 40, 4]);
});

test('an image whose size differs from the annotation space is stretched, with a note', async () => {
  const result = await renderView({
    image: await whiteImage(50, 50), size: { width: 100, height: 100 }, crop: [0, 0, 100, 100], maxSide: 128,
    style: 'outline', showLabels: false, items: [],
  });
  assert.match(result.notes[0], /image is 50×50 but the annotation space is 100×100/);
  assert.equal(result.width, 128);
});

test('labelAnchor stays inside the filled shape for self-crossing and crescent polygons', async () => {
  const { labelAnchor } = await import('../src/render.ts');
  const ring = (points: Array<[number, number]>) => points.map(([x, y], index) => ({ id: `n${index}`, x, y }));
  const insideEvenOdd = (rings: Array<Array<{ x: number; y: number }>>, x: number, y: number) => {
    let inside = false;
    for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i, i += 1) {
      if ((r[i].y > y) !== (r[j].y > y) && x < r[i].x + ((y - r[i].y) * (r[j].x - r[i].x)) / (r[j].y - r[i].y)) inside = !inside;
    }
    return inside;
  };
  const shapes = [
    // e2e fixture r6: lopsided bow-tie, its area centroid lies outside (it was drawn on a neighbour).
    { id: 'r6', label: 'r6', nodes: ring([[600, 60], [700, 160], [700, 80], [600, 160]]) },
    // e2e fixture r3: symmetric bow-tie, signed area 0.
    { id: 'r3', label: 'r3', nodes: ring([[150, 380], [250, 480], [250, 380], [150, 480]]) },
    // Crescent (C shape): centroid falls in the empty middle.
    { id: 'c', label: 'r1', nodes: ring([[0, 0], [100, 0], [100, 20], [20, 20], [20, 80], [100, 80], [100, 100], [0, 100]]) },
    // Square with a big hole: centroid falls in the hole.
    { id: 'h', label: 'w1', nodes: ring([[0, 0], [100, 0], [100, 100], [0, 100]]), holes: [ring([[10, 10], [90, 10], [90, 90], [10, 90]])] },
  ];
  for (const polygon of shapes) {
    const [x, y] = labelAnchor(polygon);
    assert.ok(insideEvenOdd([polygon.nodes, ...(polygon.holes ?? [])], x, y), `${polygon.id}: (${x}, ${y}) is outside the fill`);
  }
  // A plain convex polygon keeps the centroid.
  assert.deepEqual(labelAnchor({ id: 's', label: 'r2', nodes: ring([[0, 0], [10, 0], [10, 10], [0, 10]]) }), [5, 5]);
});
