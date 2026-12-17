import type { AnnotationPolygon, PolygonNode } from '@/types';
import {
  differenceGeometries,
  maskClipGeometry,
  multiPolygonArea,
  pointsEqual,
  ringArea,
  ringSelfIntersects,
  unionGeometries,
  type GeometryRing,
} from '../../../annotation-tool/src/lib/geometry-primitives.ts';
import { OVERLAP_RATIO, overlapArea } from './edits.ts';
import { polygonBounds, polygonStats, round1 } from './polygons.ts';

export const SUSPECT_CHECKS = [
  'invalid_ring',
  'self_intersection',
  'tiny',
  'out_of_bounds',
  'duplicate',
  'overlap',
  'bad_label',
  'kind_mismatch',
  'hole_outside',
] as const;
export type SuspectCheck = typeof SUSPECT_CHECKS[number];

export interface SuspectRow {
  check: SuspectCheck;
  /** 3 = worst. */
  severity: 1 | 2 | 3;
  ids: string[];
  labels: string[];
  detail: string;
}

export interface SuspectResult { rows: SuspectRow[]; total: number; truncated: boolean }

export const MAX_SUSPECT_ROWS = 200;
const DUPLICATE_IOU = 0.9;
const LABEL_PATTERN = /^(r|w)[1-9]\d*$/i;

function ringPoints(ring: PolygonNode[]): GeometryRing {
  const points: GeometryRing = [];
  for (const node of ring) {
    const point: [number, number] = [node.x, node.y];
    if (!points.length || !pointsEqual(points[points.length - 1], point)) points.push(point);
  }
  if (points.length > 1 && pointsEqual(points[0], points[points.length - 1])) points.pop();
  return points;
}

function ringFilledArea(ring: GeometryRing): number | null {
  try {
    return multiPolygonArea(unionGeometries([[ring]]));
  } catch {
    return null;
  }
}

function labelKind(label: string): 'ridge' | 'wart' | null {
  const match = LABEL_PATTERN.exec(label);
  if (!match) return null;
  return match[1].toLowerCase() === 'r' ? 'ridge' : 'wart';
}

function semanticKind(semantic: unknown): 'ridge' | 'wart' | null {
  if (semantic === 'main_flesh_band') return 'ridge';
  if (semantic === 'wart_flesh') return 'wart';
  return null;
}

/**
 * Pure checks over the current polygons. These are hints about the annotation only (no image analysis): every row
 * should be looked at with mask_view before anything is changed.
 */
export function findSuspects(
  polygons: AnnotationPolygon[],
  image: { width: number; height: number },
  options: { checks?: readonly SuspectCheck[]; minArea?: number } = {},
): SuspectResult {
  const enabled = new Set<SuspectCheck>(options.checks?.length ? options.checks : SUSPECT_CHECKS);
  const minArea = options.minArea ?? 20;
  const rows: Array<SuspectRow & { order: number }> = [];
  const add = (order: number, row: SuspectRow) => rows.push({ ...row, order });
  const validGeometry = new Set<string>();
  const areas = new Map<string, number>();

  polygons.forEach((polygon, order) => {
    const ids = [polygon.id];
    const labels = [polygon.label];
    const rings = [polygon.nodes, ...(polygon.holes ?? [])];
    let invalid = false;
    rings.forEach((ring, ringIndex) => {
      const name = ringIndex === 0 ? 'outer ring' : `hole ${ringIndex - 1}`;
      const points = ringPoints(ring);
      const distinct = new Set(points.map(([x, y]) => `${x},${y}`)).size;
      if (distinct < 3 || Math.abs(ringArea(points)) <= 1e-6) {
        invalid = true;
        // A symmetric bow-tie also has ~0 signed area, but it fills real pixels: report the crossing, not "~0 area".
        const filled = distinct >= 3 ? ringFilledArea(points) : null;
        if (filled !== null && filled > 1e-6) {
          if (enabled.has('self_intersection')) {
            add(order, { check: 'self_intersection', severity: 3, ids, labels,
              detail: `${name} edges cross: signed area cancels to ~0 px² but the ring fills ${round1(filled)} px²` });
          }
          return;
        }
        if (enabled.has('invalid_ring')) {
          add(order, { check: 'invalid_ring', severity: 3, ids, labels,
            detail: distinct < 3 ? `${name} has ${distinct} distinct vertices` : `${name} has ~0 area` });
        }
        return;
      }
      if (enabled.has('self_intersection') && ringSelfIntersects(points)) {
        const shoelace = Math.abs(ringArea(points));
        const filled = ringFilledArea(points);
        const touchOnly = filled !== null && Math.abs(filled - shoelace) <= Math.max(0.5, shoelace * 0.01);
        add(order, touchOnly
          ? { check: 'self_intersection', severity: 1, ids, labels,
            detail: `${name} touches itself at a vertex/edge (common in vectorized prelabels; area is unaffected)` }
          : { check: 'self_intersection', severity: 2, ids, labels,
            detail: `${name} edges cross: signed area ${round1(shoelace)} px² vs filled ${filled === null ? '?' : round1(filled)} px²` });
      }
    });
    const stats = polygonStats(polygon);
    areas.set(polygon.id, stats.area);
    if (!invalid && maskClipGeometry(polygon)) validGeometry.add(polygon.id);

    if (enabled.has('tiny') && !invalid && stats.area < minArea) {
      add(order, { check: 'tiny', severity: 2, ids, labels, detail: `area ${round1(stats.area)} px² < min_area ${minArea}` });
    }
    if (enabled.has('out_of_bounds')) {
      const outside = rings.flat().filter((node) => node.x < 0 || node.y < 0 || node.x > image.width || node.y > image.height);
      if (outside.length) {
        add(order, { check: 'out_of_bounds', severity: 2, ids, labels,
          detail: `${outside.length} vertex/vertices outside 0..${image.width} × 0..${image.height}, e.g. (${round1(outside[0].x)}, ${round1(outside[0].y)})` });
      }
    }
    const kindFromLabel = labelKind(polygon.label);
    if (enabled.has('bad_label') && !kindFromLabel) {
      add(order, { check: 'bad_label', severity: 1, ids, labels, detail: `label "${polygon.label}" is not r<n> / w<n>` });
    }
    const kindFromMeta = semanticKind(polygon.meta?.semantic);
    if (enabled.has('kind_mismatch') && kindFromLabel && kindFromMeta && kindFromLabel !== kindFromMeta) {
      add(order, { check: 'kind_mismatch', severity: 1, ids, labels,
        detail: `label says ${kindFromLabel} but meta.semantic is ${String(polygon.meta?.semantic)}` });
    }
    if (enabled.has('hole_outside') && polygon.holes?.length) {
      const outer = ringPoints(polygon.nodes);
      polygon.holes.forEach((hole, holeIndex) => {
        const points = ringPoints(hole);
        if (points.length < 3 || outer.length < 3) return;
        let outside = 0;
        try {
          outside = multiPolygonArea(differenceGeometries(unionGeometries([[points]]), unionGeometries([[outer]])));
        } catch {
          return;
        }
        if (outside > 0.5) {
          add(order, { check: 'hole_outside', severity: 2, ids, labels,
            detail: `hole ${holeIndex} lies ${round1(outside)} px² outside the outer ring` });
        }
      });
    }
  });

  if (enabled.has('duplicate') || enabled.has('overlap')) {
    const boxes = polygons.map((polygon) => polygonBounds(polygon));
    for (let i = 0; i < polygons.length; i += 1) {
      if (!validGeometry.has(polygons[i].id)) continue;
      for (let j = i + 1; j < polygons.length; j += 1) {
        if (!validGeometry.has(polygons[j].id)) continue;
        const a = boxes[i];
        const b = boxes[j];
        if (a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top) continue;
        const shared = overlapArea(polygons[i], polygons[j]);
        if (shared <= 0) continue;
        const areaA = areas.get(polygons[i].id) ?? 0;
        const areaB = areas.get(polygons[j].id) ?? 0;
        const iou = shared / Math.max(1e-9, areaA + areaB - shared);
        const smaller = Math.min(areaA, areaB);
        const ids = [polygons[i].id, polygons[j].id];
        const labels = [polygons[i].label, polygons[j].label];
        if (iou > DUPLICATE_IOU) {
          if (enabled.has('duplicate')) {
            add(i, { check: 'duplicate', severity: 3, ids, labels, detail: `IoU ${iou.toFixed(2)} (${round1(shared)} px² shared)` });
          }
        } else if (enabled.has('overlap') && smaller > 0 && shared / smaller > OVERLAP_RATIO) {
          add(i, { check: 'overlap', severity: 2, ids, labels,
            detail: `${round1(shared)} px² shared = ${Math.round((shared / smaller) * 100)} % of the smaller polygon` });
        }
      }
    }
  }

  const checkOrder = new Map(SUSPECT_CHECKS.map((check, index) => [check, index]));
  rows.sort((left, right) => right.severity - left.severity
    || checkOrder.get(left.check)! - checkOrder.get(right.check)!
    || left.order - right.order);
  const total = rows.length;
  return {
    rows: rows.slice(0, MAX_SUSPECT_ROWS).map(({ order: _order, ...row }) => row),
    total,
    truncated: total > MAX_SUSPECT_ROWS,
  };
}
