import type { AnnotationPolygon, PolygonNode } from '@/types';
import {
  createId,
  differenceGeometries,
  indexSourceVertices,
  intersectionGeometries,
  maskClipGeometry,
  multiPolygonArea,
  normalizeRing,
  pointsEqual,
  polygonRings,
  restoreSourceVertices,
  ringArea,
  ringSelfIntersects,
  unionClipInputs,
  type GeometryMultiPolygon,
  type GeometryRing,
} from '../../../annotation-tool/src/lib/geometry-primitives.ts';
import {
  createSplitLabelAllocator,
  nextLabel,
  semanticForLabelKind,
  splitPieceMeta,
  type PolygonLabelKind,
} from '../../../annotation-tool/src/lib/polygon-labels.ts';
import { polygonBounds, polygonStats, resolvePolygonId, round1 } from './polygons.ts';

export type Point = [number, number];

export type EditOp =
  | { op: 'create'; nodes: Point[]; holes?: Point[][]; label?: string; kind?: PolygonLabelKind }
  | { op: 'replace'; id: string; nodes: Point[]; holes?: Point[][] }
  | { op: 'add_region'; id: string; nodes: Point[] }
  | { op: 'subtract_region'; id: string; nodes: Point[] }
  | { op: 'merge'; ids: string[]; label?: string }
  | { op: 'relabel'; id: string; label: string }
  | { op: 'remove_hole'; id: string; hole_index: number }
  | { op: 'delete'; id: string };

export const LABEL_RE = /^(r|w)[1-9]\d*$/;
/** Overlap with another polygon above this share of the smaller one is reported (plan warning, suspect row). */
export const OVERLAP_RATIO = 0.05;
const AREA_EPSILON = 0.01;

export class EditError extends Error {
  index: number;
  constructor(index: number, message: string) {
    super(`edit #${index}: ${message}`);
    this.name = 'EditError';
    this.index = index;
  }
}

export interface ChangeRow {
  op: 'create' | 'split' | 'modify' | 'relabel' | 'delete';
  id: string;
  labelBefore: string | null;
  labelAfter: string | null;
  areaBefore: number | null;
  areaAfter: number | null;
  verticesBefore: number | null;
  verticesAfter: number | null;
  bbox: [number, number, number, number];
  notes: string[];
}

export interface PlanComputation {
  before: AnnotationPolygon[];
  after: AnnotationPolygon[];
  rows: ChangeRow[];
  warnings: string[];
  summary: string;
  /** Ids of polygons that are new or whose geometry/label changed (for previews). */
  changedIds: string[];
  /** Ids that existed before and are gone after (deleted or merged away). */
  removedIds: string[];
}

export interface EditContext { width: number; height: number }

const kindOfLabel = (label: string): PolygonLabelKind => (label.startsWith('r') ? 'ridge' : 'wart');

function checkLabel(index: number, label: string) {
  if (!LABEL_RE.test(label)) throw new EditError(index, `label "${label}" must look like r<n> or w<n> (n ≥ 1, lowercase)`);
}

/** Drop a closing duplicate and consecutive duplicates; never removes any other vertex. */
function cleanRing(points: Point[]): GeometryRing {
  const ring: GeometryRing = [];
  for (const point of points) {
    if (!ring.length || !pointsEqual(ring[ring.length - 1], point)) ring.push([point[0], point[1]]);
  }
  if (ring.length > 1 && pointsEqual(ring[0], ring[ring.length - 1])) ring.pop();
  return ring;
}

function validateRing(index: number, ring: GeometryRing, what: string) {
  const distinct = new Set(ring.map(([x, y]) => `${x},${y}`));
  if (distinct.size < 3) throw new EditError(index, `${what} needs at least 3 distinct points`);
  if (Math.abs(ringArea(ring)) <= 1e-6) {
    // A symmetric bow-tie has zero signed area too; name the real problem when the ring fills pixels.
    if (ringSelfIntersects(ring) && multiPolygonArea(unionClipInputs([[ring]])) > 1e-6) {
      throw new EditError(index, `${what} intersects itself`);
    }
    throw new EditError(index, `${what} has zero area`);
  }
  if (ringSelfIntersects(ring)) throw new EditError(index, `${what} intersects itself`);
}

interface ClampCounter { clamped: number }

function inputRing(index: number, points: Point[], ctx: EditContext, counter: ClampCounter, what: string): GeometryRing {
  const clamped = points.map(([x, y]): Point => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new EditError(index, `${what} has a non-finite coordinate`);
    const cx = Math.min(ctx.width, Math.max(0, x));
    const cy = Math.min(ctx.height, Math.max(0, y));
    if (cx !== x || cy !== y) counter.clamped += 1;
    return [cx, cy];
  });
  const ring = cleanRing(clamped);
  validateRing(index, ring, what);
  return ring;
}

/** Nodes for an agent-given ring: a vertex at exactly the coordinates of an existing node keeps that node. */
function nodesFor(ring: GeometryRing, reuse: PolygonNode[][] = []): PolygonNode[] {
  const byPosition = new Map<string, PolygonNode>();
  for (const source of reuse) for (const node of source) {
    const key = `${node.x},${node.y}`;
    if (!byPosition.has(key)) byPosition.set(key, node);
  }
  const used = new Set<string>();
  return ring.map(([x, y]) => {
    const existing = byPosition.get(`${x},${y}`);
    if (existing && !used.has(existing.id)) {
      used.add(existing.id);
      return { ...existing };
    }
    return { id: createId(), x, y, isAnchor: true };
  });
}

function shapeHoles(index: number, outer: GeometryRing, holes: GeometryRing[]) {
  holes.forEach((hole, holeIndex) => {
    let outside: number;
    try {
      outside = multiPolygonArea(differenceGeometries([hole], [outer]));
    } catch {
      throw new EditError(index, `hole ${holeIndex} could not be checked against the outer ring`);
    }
    if (outside > AREA_EPSILON) throw new EditError(index, `hole ${holeIndex} is not inside the outer ring`);
  });
}

/** Clipping result → polygons (outer + holes), re-attaching original node ids (copied from polygon-paint.ts toShapes). */
function toShapes(geometry: GeometryMultiPolygon, sourceRings: PolygonNode[][]) {
  const sources = indexSourceVertices(sourceRings);
  return geometry.flatMap((component) => {
    const rings = component.map((item) => normalizeRing(item));
    if (rings.some((item) => !item)) throw new Error('Invalid clipping result');
    const [outer, ...holes] = rings as GeometryRing[];
    const area = Math.abs(ringArea(outer)) - holes.reduce((sum, hole) => sum + Math.abs(ringArea(hole)), 0);
    if (area < AREA_EPSILON) return [];
    const toNodes = (item: GeometryRing) => restoreSourceVertices(item.map(([x, y]) => ({ x, y })), sources);
    return [{ area, nodes: toNodes(outer), ...(holes.length ? { holes: holes.map(toNodes) } : {}) }];
  });
}

function withGeometry(polygon: AnnotationPolygon, nodes: PolygonNode[], holes: PolygonNode[][] | undefined): AnnotationPolygon {
  const next: AnnotationPolygon = { ...polygon, nodes, meta: { ...polygon.meta, source: 'human' } };
  if (holes && holes.length) next.holes = holes; else delete next.holes;
  return next;
}

/** Intersection area of two polygons (0 when bounding boxes are apart or the geometry cannot be clipped). */
export function overlapArea(a: AnnotationPolygon, b: AnnotationPolygon): number {
  const boxA = polygonBounds(a);
  const boxB = polygonBounds(b);
  if (boxA.right <= boxB.left || boxB.right <= boxA.left || boxA.bottom <= boxB.top || boxB.bottom <= boxA.top) return 0;
  const geometryA = maskClipGeometry(a);
  const geometryB = maskClipGeometry(b);
  if (!geometryA || !geometryB) return 0;
  try {
    return multiPolygonArea(intersectionGeometries(geometryA, geometryB));
  } catch {
    return 0;
  }
}

/**
 * Applies `edits` in order to a copy of `before`. Untouched polygons stay the same objects in the same order (their
 * JSON is byte-identical). Throws EditError (with the edit index) on the first invalid edit: nothing is planned.
 */
export function applyEdits(before: AnnotationPolygon[], edits: EditOp[], ctx: EditContext): PlanComputation {
  let working = [...before];
  const notes = new Map<string, string[]>();
  const note = (id: string, text: string) => notes.set(id, [...(notes.get(id) ?? []), text]);
  const counter: ClampCounter = { clamped: 0 };
  const opNotes: string[] = [];
  const opWarnings: string[] = [];

  const target = (index: number, ref: string, action: string) => {
    let polygon: AnnotationPolygon;
    try {
      polygon = resolvePolygonId(working, ref);
    } catch (error) {
      throw new EditError(index, (error as Error).message);
    }
    if (polygon.meta?.locked) {
      throw new EditError(index, `polygon ${polygon.id} (${polygon.label}) is locked in the editor (meta.locked); cannot ${action} it`);
    }
    return polygon;
  };
  const geometryOf = (index: number, polygon: AnnotationPolygon) => {
    const geometry = maskClipGeometry(polygon);
    if (!geometry) {
      throw new EditError(index, `polygon ${polygon.id} (${polygon.label}) has invalid geometry; redraw it with replace`);
    }
    return geometry;
  };
  const replaceAt = (id: string, items: AnnotationPolygon[]) => {
    const position = working.findIndex((polygon) => polygon.id === id);
    working = [...working.slice(0, position), ...items, ...working.slice(position + 1)];
  };
  const clip = (index: number, run: () => GeometryMultiPolygon, what: string) => {
    try {
      return run();
    } catch {
      throw new EditError(index, `${what} failed (degenerate geometry); simplify the region`);
    }
  };
  const shapesOf = (index: number, geometry: GeometryMultiPolygon, sources: PolygonNode[][], what: string) => {
    try {
      return toShapes(geometry, sources);
    } catch {
      throw new EditError(index, `${what} produced a self-intersecting ring; simplify the region`);
    }
  };

  edits.forEach((edit, index) => {
    switch (edit.op) {
      case 'create': {
        if (!edit.label && !edit.kind) throw new EditError(index, 'create needs a label (r<n>/w<n>) or a kind (ridge/wart)');
        if (edit.label) checkLabel(index, edit.label);
        if (edit.label && edit.kind && kindOfLabel(edit.label) !== edit.kind) {
          throw new EditError(index, `label ${edit.label} does not match kind ${edit.kind}`);
        }
        const kind = edit.label ? kindOfLabel(edit.label) : edit.kind!;
        const label = edit.label ?? nextLabel(working, kind);
        const outer = inputRing(index, edit.nodes, ctx, counter, 'nodes');
        const holes = (edit.holes ?? []).map((hole, holeIndex) => inputRing(index, hole, ctx, counter, `hole ${holeIndex}`));
        shapeHoles(index, outer, holes);
        const created: AnnotationPolygon = {
          id: createId(),
          label,
          nodes: nodesFor(outer),
          ...(holes.length ? { holes: holes.map((hole) => nodesFor(hole)) } : {}),
          meta: { semantic: semanticForLabelKind(kind), source: 'human' },
        };
        working = [...working, created];
        note(created.id, `created by edit #${index}`);
        opNotes.push(`create ${label}`);
        break;
      }
      case 'replace': {
        const polygon = target(index, edit.id, 'replace');
        const outer = inputRing(index, edit.nodes, ctx, counter, 'nodes');
        const holes = (edit.holes ?? []).map((hole, holeIndex) => inputRing(index, hole, ctx, counter, `hole ${holeIndex}`));
        shapeHoles(index, outer, holes);
        const reuse = polygonRings(polygon);
        replaceAt(polygon.id, [withGeometry(polygon, nodesFor(outer, reuse), holes.map((hole) => nodesFor(hole, reuse)))]);
        note(polygon.id, `replaced by edit #${index}`);
        opNotes.push(`replace ${polygon.label}`);
        break;
      }
      case 'add_region': {
        const polygon = target(index, edit.id, 'change');
        const region = inputRing(index, edit.nodes, ctx, counter, 'region');
        const regionNodes = nodesFor(region);
        const geometry = geometryOf(index, polygon);
        const union = clip(index, () => unionClipInputs([geometry, [region]]), 'union');
        if (union.length !== 1) {
          throw new EditError(index, geometry.length > 1
            ? `polygon ${polygon.id} (${polygon.label}) touches itself and clips as ${geometry.length} parts; the region must join them into one piece, or use replace`
            : `region does not touch polygon ${polygon.id} (${polygon.label}); use create`);
        }
        const shapes = shapesOf(index, union, [...polygonRings(polygon), regionNodes], 'union');
        if (shapes.length !== 1) throw new EditError(index, `region does not touch polygon ${polygon.id} (${polygon.label}); use create`);
        const areaBefore = polygonStats(polygon).area;
        replaceAt(polygon.id, [withGeometry(polygon, shapes[0].nodes, shapes[0].holes)]);
        if (shapes[0].area - areaBefore <= AREA_EPSILON) note(polygon.id, `edit #${index}: region adds no area`);
        note(polygon.id, `region added by edit #${index}`);
        opNotes.push(`add_region ${polygon.label}`);
        break;
      }
      case 'subtract_region': {
        const polygon = target(index, edit.id, 'change');
        const region = inputRing(index, edit.nodes, ctx, counter, 'region');
        const regionNodes = nodesFor(region);
        const geometry = geometryOf(index, polygon);
        if (geometry.length > 1) {
          opWarnings.push(`edit #${index}: ${polygon.label} (${polygon.id}) touches itself and clips as ${geometry.length} parts; `
            + 'subtracting also splits it at those pinch points (extra pieces get new labels, as in the editor\'s Paint (−))');
        }
        const rest = clip(index, () => differenceGeometries(geometry, [region]), 'difference');
        if (Math.abs(multiPolygonArea(rest) - multiPolygonArea(geometry)) <= AREA_EPSILON) {
          throw new EditError(index, `region does not overlap polygon ${polygon.id} (${polygon.label})`);
        }
        const shapes = shapesOf(index, rest, [...polygonRings(polygon), regionNodes], 'difference');
        if (!shapes.length) throw new EditError(index, `region covers all of polygon ${polygon.id} (${polygon.label}); use delete`);
        shapes.sort((a, b) => b.area - a.area);
        const allocate = createSplitLabelAllocator(working);
        const pieces = shapes.map((shape, order) => {
          if (order === 0) return withGeometry(polygon, shape.nodes, shape.holes);
          const label = allocate(polygon.label);
          const piece: AnnotationPolygon = {
            id: createId(),
            label,
            nodes: shape.nodes,
            ...(shape.holes ? { holes: shape.holes } : {}),
            meta: label === polygon.label ? { ...polygon.meta, source: 'human' } : splitPieceMeta(polygon.meta),
          };
          note(piece.id, `split from ${polygon.label} (${polygon.id}) by edit #${index}`);
          return piece;
        });
        replaceAt(polygon.id, pieces);
        note(polygon.id, pieces.length > 1
          ? `edit #${index} split it into ${pieces.length} pieces (largest keeps id/label): ${pieces.map((piece) => piece.label).join(', ')}`
          : `region subtracted by edit #${index}`);
        opNotes.push(pieces.length > 1
          ? `subtract_region ${polygon.label} → split into ${pieces.map((piece) => piece.label).join(' + ')}`
          : `subtract_region ${polygon.label}`);
        break;
      }
      case 'merge': {
        const polygons = edit.ids.map((ref) => target(index, ref, 'merge'));
        if (new Set(polygons.map((polygon) => polygon.id)).size !== polygons.length) {
          throw new EditError(index, 'merge ids must name different polygons');
        }
        if (edit.label) checkLabel(index, edit.label);
        const union = clip(index, () => unionClipInputs(polygons.map((polygon) => geometryOf(index, polygon))), 'union');
        if (union.length !== 1) {
          throw new EditError(index, `the polygons do not form one piece (${union.length} separate parts); they must touch or overlap to merge`);
        }
        const shapes = shapesOf(index, union, polygons.flatMap((polygon) => polygonRings(polygon)), 'union');
        if (shapes.length !== 1) throw new EditError(index, 'the merged result is not one piece');
        const [first, ...others] = polygons;
        const merged = withGeometry(first, shapes[0].nodes, shapes[0].holes);
        if (edit.label) {
          merged.label = edit.label;
          merged.meta = { ...merged.meta, semantic: semanticForLabelKind(kindOfLabel(edit.label)) };
        }
        replaceAt(first.id, [merged]);
        const removed = new Set(others.map((polygon) => polygon.id));
        working = working.filter((polygon) => !removed.has(polygon.id));
        for (const other of others) note(other.id, `merged into ${first.id} by edit #${index}`);
        note(first.id, `edit #${index} merged ${others.map((polygon) => polygon.label).join(', ')} into it`);
        opNotes.push(`merge ${polygons.map((polygon) => polygon.label).join(' + ')} → ${merged.label}`);
        break;
      }
      case 'relabel': {
        const polygon = target(index, edit.id, 'relabel');
        checkLabel(index, edit.label);
        replaceAt(polygon.id, [{
          ...polygon,
          label: edit.label,
          meta: { ...polygon.meta, semantic: semanticForLabelKind(kindOfLabel(edit.label)), source: 'human' },
        }]);
        note(polygon.id, `relabeled by edit #${index}`);
        opNotes.push(`relabel ${polygon.label} → ${edit.label}`);
        break;
      }
      case 'remove_hole': {
        const polygon = target(index, edit.id, 'change');
        const holes = polygon.holes ?? [];
        if (!Number.isInteger(edit.hole_index) || edit.hole_index < 0 || edit.hole_index >= holes.length) {
          throw new EditError(index, `polygon ${polygon.id} (${polygon.label}) has ${holes.length} hole(s); hole_index ${edit.hole_index} does not exist`);
        }
        replaceAt(polygon.id, [withGeometry(polygon, polygon.nodes, holes.filter((_, holeIndex) => holeIndex !== edit.hole_index))]);
        note(polygon.id, `hole ${edit.hole_index} removed by edit #${index}`);
        opNotes.push(`remove_hole ${polygon.label}[${edit.hole_index}]`);
        break;
      }
      case 'delete': {
        const polygon = target(index, edit.id, 'delete');
        working = working.filter((item) => item.id !== polygon.id);
        note(polygon.id, `deleted by edit #${index}`);
        opNotes.push(`delete ${polygon.label}`);
        break;
      }
      default:
        throw new EditError(index, `unknown op ${(edit as { op?: string }).op}`);
    }
  });

  const change = describeChange(before, working, notes);
  if (!change.rows.length) throw new EditError(edits.length - 1, 'the edits change nothing');
  change.warnings.unshift(...opWarnings);
  if (counter.clamped) {
    change.warnings.unshift(`${counter.clamped} vertex/vertices were outside the image and were clamped into 0..${ctx.width} × 0..${ctx.height}`);
  }
  return { ...change, summary: `${opNotes.join('; ')} (${change.counts})` };
}

/**
 * Before/after table, new-overlap warnings and changed/removed ids for a change from `before` to `next`. `after` is
 * normalized to exactly what JSON will carry (no undefined keys), so later deep-equal checks are byte-exact.
 */
export function describeChange(
  before: AnnotationPolygon[],
  next: AnnotationPolygon[],
  notes: Map<string, string[]> = new Map(),
): Omit<PlanComputation, 'summary'> & { counts: string } {
  const after = JSON.parse(JSON.stringify(next)) as AnnotationPolygon[];
  const beforeById = new Map(before.map((polygon) => [polygon.id, polygon]));
  const afterById = new Map(after.map((polygon) => [polygon.id, polygon]));
  const rows: ChangeRow[] = [];
  const changedIds: string[] = [];
  for (const polygon of after) {
    const previous = beforeById.get(polygon.id);
    if (previous && JSON.stringify(previous) === JSON.stringify(polygon)) continue;
    changedIds.push(polygon.id);
    const stats = polygonStats(polygon);
    const previousStats = previous ? polygonStats(previous) : null;
    const geometryChanged = !previous
      || JSON.stringify([previous.nodes, previous.holes ?? []]) !== JSON.stringify([polygon.nodes, polygon.holes ?? []]);
    const itemNotes = notes.get(polygon.id) ?? [];
    rows.push({
      op: !previous ? (itemNotes.some((text) => text.startsWith('split from')) ? 'split' : 'create') : geometryChanged ? 'modify' : 'relabel',
      id: polygon.id,
      labelBefore: previous?.label ?? null,
      labelAfter: polygon.label,
      areaBefore: previousStats ? previousStats.area : null,
      areaAfter: stats.area,
      verticesBefore: previousStats ? previousStats.vertices : null,
      verticesAfter: stats.vertices,
      bbox: stats.bbox,
      notes: itemNotes,
    });
  }
  const removedIds: string[] = [];
  for (const polygon of before) {
    if (afterById.has(polygon.id)) continue;
    removedIds.push(polygon.id);
    const stats = polygonStats(polygon);
    rows.push({
      op: 'delete', id: polygon.id, labelBefore: polygon.label, labelAfter: null, areaBefore: stats.area, areaAfter: null,
      verticesBefore: stats.vertices, verticesAfter: null, bbox: stats.bbox, notes: notes.get(polygon.id) ?? [],
    });
  }
  let created = 0;
  let modified = 0;
  for (const row of rows) {
    if (row.op === 'create' || row.op === 'split') created += 1;
    else if (row.op !== 'delete') modified += 1;
  }
  return {
    before,
    after,
    rows,
    warnings: newOverlapWarnings(before, after, changedIds),
    changedIds,
    removedIds,
    counts: `${created} new, ${modified} changed, ${removedIds.length} removed`,
  };
}

function newOverlapWarnings(before: AnnotationPolygon[], after: AnnotationPolygon[], changedIds: string[]): string[] {
  const warnings: string[] = [];
  const beforeById = new Map(before.map((polygon) => [polygon.id, polygon]));
  const seen = new Set<string>();
  for (const id of changedIds) {
    const polygon = after.find((item) => item.id === id)!;
    const area = polygonStats(polygon).area;
    for (const other of after) {
      if (other.id === id) continue;
      const pairKey = [id, other.id].sort().join('|');
      if (seen.has(pairKey)) continue;
      seen.add(pairKey);
      const shared = overlapArea(polygon, other);
      if (shared <= 0) continue;
      const smaller = Math.min(area, polygonStats(other).area);
      if (smaller <= 0 || shared / smaller <= OVERLAP_RATIO) continue;
      const previous = beforeById.get(id);
      const previousOther = beforeById.get(other.id);
      if (previous && previousOther) {
        const previousShared = overlapArea(previous, previousOther);
        const previousSmaller = Math.min(polygonStats(previous).area, polygonStats(previousOther).area);
        if (previousSmaller > 0 && previousShared / previousSmaller > OVERLAP_RATIO && shared <= previousShared + AREA_EPSILON) continue;
      }
      warnings.push(`${polygon.label} (${id}) overlaps ${other.label} (${other.id}) by ${round1(shared)} px² `
        + `(${Math.round((shared / smaller) * 100)} % of the smaller one)`);
    }
  }
  return warnings;
}
