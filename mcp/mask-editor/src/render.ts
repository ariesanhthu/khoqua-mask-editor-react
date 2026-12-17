import sharp from 'sharp';
import type { AnnotationPolygon } from '@/types';
import { labelColor } from '../../../annotation-tool/src/lib/label-colors.ts';
import { polygonBounds } from './polygons.ts';

export type Box = [number, number, number, number];

export interface DrawItem {
  polygon: AnnotationPolygon;
  /** Short text drawn after the label, e.g. "#3". */
  tag?: string;
  /** Draw as a dashed white outline (before-state in previews). */
  dashed?: boolean;
}

export interface RenderRequest {
  image: Buffer;
  /** Coordinate space of the polygons (file.width × file.height). */
  size: { width: number; height: number };
  crop: Box;
  maxSide: number;
  style: 'fill' | 'outline';
  showLabels: boolean;
  items: DrawItem[];
}

export interface RenderResult {
  jpeg: Buffer;
  width: number;
  height: number;
  /** Output pixels per original pixel: original x = crop[0] + image_x / scale. */
  scale: number;
  crop: Box;
  /** Polygons actually drawn (inside the crop), in draw order. */
  drawn: DrawItem[];
  notes: string[];
}

export const FILL_OPACITY = 0.35;
const MAX_UPSCALE = 4;

/** Integer crop box around `box` plus `pad`, clamped into the image. */
export function cropAround(box: Box, pad: number, size: { width: number; height: number }): Box {
  return clampCrop([box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad], size);
}

export function clampCrop(box: Box, size: { width: number; height: number }): Box {
  const x0 = Math.max(0, Math.min(size.width - 1, Math.floor(box[0])));
  const y0 = Math.max(0, Math.min(size.height - 1, Math.floor(box[1])));
  const x1 = Math.max(x0 + 1, Math.min(size.width, Math.ceil(box[2])));
  const y1 = Math.max(y0 + 1, Math.min(size.height, Math.ceil(box[3])));
  return [x0, y0, x1, y1];
}

export function unionBox(polygons: AnnotationPolygon[]): Box | null {
  if (!polygons.length) return null;
  let box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const polygon of polygons) {
    const bounds = polygonBounds(polygon);
    box = [Math.min(box[0], bounds.left), Math.min(box[1], bounds.top), Math.max(box[2], bounds.right), Math.max(box[3], bounds.bottom)];
  }
  return box;
}

/** `hsl(h, s%, l%)` (labelColor output) → `#rrggbb`, so the SVG renderer needs no CSS colour support. */
export function hslToHex(color: string): string {
  const match = /hsl\(\s*([\d.]+)\s*,\s*([\d.]+)%\s*,\s*([\d.]+)%\s*\)/.exec(color);
  if (!match) return '#ff00ff';
  const h = Number(match[1]) / 360;
  const s = Number(match[2]) / 100;
  const l = Number(match[3]) / 100;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number) => {
    let value = t;
    if (value < 0) value += 1;
    if (value > 1) value -= 1;
    if (value < 1 / 6) return p + (q - p) * 6 * value;
    if (value < 1 / 2) return q;
    if (value < 2 / 3) return p + (q - p) * (2 / 3 - value) * 6;
    return p;
  };
  return `#${[h + 1 / 3, h, h - 1 / 3].map((t) => Math.round(channel(t) * 255).toString(16).padStart(2, '0')).join('')}`;
}

const escapeXml = (text: string) => text.replace(/[<>&"']/g, (char) => `&#${char.charCodeAt(0)};`);

type Ring = AnnotationPolygon['nodes'];

/** Even-odd inside test over every ring, the same fill rule the overlay is drawn with. */
function insideEvenOdd(rings: Ring[], x: number, y: number): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
      const a = ring[index];
      const b = ring[previous];
      if ((a.y > y) !== (b.y > y) && x < a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y)) inside = !inside;
    }
  }
  return inside;
}

/**
 * Where to draw the label: the area centroid of the outer ring when it lies inside the filled shape, otherwise the
 * middle of the widest filled span on a few horizontal scanlines (crescents, self-crossing rings and big holes put
 * the centroid outside, where the label would sit on a neighbour and could be read as that polygon).
 */
export function labelAnchor(polygon: AnnotationPolygon): [number, number] {
  const rings = [polygon.nodes, ...(polygon.holes ?? [])].filter((ring) => ring.length >= 3);
  let area = 0; let cx = 0; let cy = 0;
  const nodes = polygon.nodes;
  for (let index = 0; index < nodes.length; index += 1) {
    const a = nodes[index];
    const b = nodes[(index + 1) % nodes.length];
    const cross = a.x * b.y - b.x * a.y;
    area += cross;
    cx += (a.x + b.x) * cross;
    cy += (a.y + b.y) * cross;
  }
  if (Math.abs(area) > 1e-6) {
    const centroid: [number, number] = [cx / (3 * area), cy / (3 * area)];
    if (insideEvenOdd(rings, centroid[0], centroid[1])) return centroid;
  }
  const bounds = polygonBounds(polygon);
  let best: [number, number] | null = null;
  let bestWidth = 0;
  for (let step = 1; step <= 15; step += 1) {
    const y = bounds.top + ((bounds.bottom - bounds.top) * step) / 16;
    const xs: number[] = [];
    for (const ring of rings) {
      for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
        const a = ring[index];
        const b = ring[previous];
        if ((a.y > y) !== (b.y > y)) xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
      }
    }
    xs.sort((left, right) => left - right);
    for (let index = 0; index + 1 < xs.length; index += 2) {
      const width = xs[index + 1] - xs[index];
      if (width > bestWidth) { bestWidth = width; best = [(xs[index] + xs[index + 1]) / 2, y]; }
    }
  }
  return best ?? [(bounds.left + bounds.right) / 2, (bounds.top + bounds.bottom) / 2];
}

/**
 * Crops the original image, resizes it, then draws the polygons as an SVG overlay in OUTPUT pixels (crisp 2 px
 * strokes at any zoom). Fill = labelColor(label) at 35 % opacity, holes cut with evenodd.
 */
export async function renderView(request: RenderRequest): Promise<RenderResult> {
  const notes: string[] = [];
  // Decode once to raw pixels (EXIF orientation applied, as browsers show it); no intermediate re-encoding.
  const oriented = await sharp(request.image).rotate().raw().toBuffer({ resolveWithObject: true });
  const channels = oriented.info.channels;
  let base = oriented.data;
  if (oriented.info.width !== request.size.width || oriented.info.height !== request.size.height) {
    notes.push(`image is ${oriented.info.width}×${oriented.info.height} but the annotation space is `
      + `${request.size.width}×${request.size.height}; the image was stretched to the annotation space`);
    base = await sharp(base, { raw: { width: oriented.info.width, height: oriented.info.height, channels } })
      .resize(request.size.width, request.size.height, { fit: 'fill' }).raw().toBuffer();
  }
  const crop = clampCrop(request.crop, request.size);
  const cropWidth = crop[2] - crop[0];
  const cropHeight = crop[3] - crop[1];
  const scale = Math.min(MAX_UPSCALE, request.maxSide / Math.max(cropWidth, cropHeight));
  const width = Math.max(1, Math.round(cropWidth * scale));
  const height = Math.max(1, Math.round(cropHeight * scale));
  const X = (x: number) => ((x - crop[0]) * scale).toFixed(2);
  const Y = (y: number) => ((y - crop[1]) * scale).toFixed(2);

  const drawn: DrawItem[] = [];
  const shapes: string[] = [];
  const texts: string[] = [];
  for (const item of request.items) {
    const bounds = polygonBounds(item.polygon);
    if (bounds.right < crop[0] || bounds.left > crop[2] || bounds.bottom < crop[1] || bounds.top > crop[3]) continue;
    drawn.push(item);
    const d = [item.polygon.nodes, ...(item.polygon.holes ?? [])]
      .filter((ring) => ring.length >= 2)
      .map((ring) => `M${ring.map((node) => `${X(node.x)} ${Y(node.y)}`).join(' L')} Z`)
      .join(' ');
    if (!d) continue;
    const color = hslToHex(labelColor(item.polygon.label));
    if (item.dashed) {
      shapes.push(`<path d="${d}" fill="none" stroke="#000000" stroke-width="3" stroke-opacity="0.6"/>`);
      shapes.push(`<path d="${d}" fill="none" stroke="#ffffff" stroke-width="1.5" stroke-dasharray="6 4"/>`);
      continue;
    }
    const fill = request.style === 'fill' ? `fill="${color}" fill-opacity="${FILL_OPACITY}"` : 'fill="none"';
    shapes.push(`<path d="${d}" ${fill} fill-rule="evenodd" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>`);
    if (request.showLabels) {
      const [ax, ay] = labelAnchor(item.polygon);
      const tx = Math.min(width - 4, Math.max(4, (ax - crop[0]) * scale));
      const ty = Math.min(height - 4, Math.max(12, (ay - crop[1]) * scale));
      const text = escapeXml(item.tag ? `${item.polygon.label} ${item.tag}` : item.polygon.label);
      texts.push(`<text x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" font-family="Arial, Helvetica, sans-serif" font-size="12" `
        + `font-weight="bold" fill="#ffffff" stroke="#000000" stroke-width="3" paint-order="stroke" text-anchor="middle">${text}</text>`);
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`
    + `${shapes.join('')}${texts.join('')}</svg>`;
  const jpeg = await sharp(base, { raw: { width: request.size.width, height: request.size.height, channels } })
    .extract({ left: crop[0], top: crop[1], width: cropWidth, height: cropHeight })
    .resize(width, height, { fit: 'fill', kernel: scale > 1 ? 'nearest' : 'lanczos3' })
    .composite([{ input: Buffer.from(svg), left: 0, top: 0 }])
    .jpeg({ quality: 85 })
    .toBuffer();
  return { jpeg, width, height, scale: Math.round(scale * 10000) / 10000, crop, drawn, notes };
}
