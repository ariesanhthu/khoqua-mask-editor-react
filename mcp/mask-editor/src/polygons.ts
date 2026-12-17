import type { AnnotationPolygon, EditorBootstrap, MaskOperation } from '@/types';
import {
  maskClipGeometry,
  multiPolygonArea,
  ringArea,
  type GeometryBounds,
} from '../../../annotation-tool/src/lib/geometry-primitives.ts';
import { polygonLabelKind } from '../../../annotation-tool/src/lib/polygon-labels.ts';

export type PolygonSource = 'saved' | 'prelabel' | 'raster' | 'none';

export interface CurrentPolygons {
  source: PolygonSource;
  polygons: AnnotationPolygon[];
  /** False only for `raster`: the mask is a stored PNG / brush strokes, not polygons. */
  editable: boolean;
  reason?: string;
}

/**
 * Current polygons of a file, mirroring `polygonsFromOperations` + `createServerSeed` in
 * annotation-tool/src/components/editor-workspace.tsx: operations come from the saved annotation, else from the
 * prelabel; polygons are current only when the last operation is POLYGON_SET.
 */
export function currentPolygons(bootstrap: Pick<EditorBootstrap, 'annotation' | 'prelabelOperations'>): CurrentPolygons {
  const annotation = bootstrap.annotation;
  const operations: MaskOperation[] = annotation
    ? annotation.segmentation.maskOperations ?? []
    : bootstrap.prelabelOperations ?? [];
  const last = operations.at(-1);
  if (last?.type === 'POLYGON_SET') {
    return { source: annotation ? 'saved' : 'prelabel', polygons: last.polygons, editable: true };
  }
  const storedRaster = Boolean(annotation && (annotation.segmentation as { maskStorageKey?: string }).maskStorageKey);
  if (operations.length || storedRaster) {
    return {
      source: 'raster',
      polygons: [],
      editable: false,
      reason: 'the saved mask is a raster (stored PNG, brush strokes or reset to prediction), not polygons. '
        + 'Open the image once in the editor and save it there so the mask becomes polygons, then plan again.',
    };
  }
  return { source: 'none', polygons: [], editable: true };
}

export interface PolygonStats {
  id: string;
  label: string;
  kind: 'ridge' | 'wart' | 'unknown';
  /** Outer ring area minus holes, px² (self-touching rings are cleaned the same way the editor clips them). */
  area: number;
  bbox: [number, number, number, number];
  vertices: number;
  holes: number;
  source: string;
  locked: boolean;
}

export function polygonBounds(polygon: Pick<AnnotationPolygon, 'nodes'>): GeometryBounds {
  let left = Infinity; let right = -Infinity; let top = Infinity; let bottom = -Infinity;
  for (const node of polygon.nodes) {
    if (node.x < left) left = node.x;
    if (node.x > right) right = node.x;
    if (node.y < top) top = node.y;
    if (node.y > bottom) bottom = node.y;
  }
  return { left, right, top, bottom };
}

export function polygonAreaPx(polygon: AnnotationPolygon): number {
  const geometry = maskClipGeometry(polygon);
  if (geometry) return multiPolygonArea(geometry);
  // Invalid geometry (fewer than 3 distinct points, ~0 area): fall back to the signed shoelace sum.
  const outer = Math.abs(ringArea(polygon.nodes.map((node): [number, number] => [node.x, node.y])));
  const holes = (polygon.holes ?? []).reduce((sum, ring) => sum + Math.abs(ringArea(ring.map((node): [number, number] => [node.x, node.y]))), 0);
  return Math.max(0, outer - holes);
}

export function polygonStats(polygon: AnnotationPolygon): PolygonStats {
  const bounds = polygonBounds(polygon);
  return {
    id: polygon.id,
    label: polygon.label,
    kind: polygonLabelKind(polygon) ?? 'unknown',
    area: polygonAreaPx(polygon),
    bbox: [bounds.left, bounds.top, bounds.right, bounds.bottom],
    vertices: polygon.nodes.length + (polygon.holes ?? []).reduce((sum, ring) => sum + ring.length, 0),
    holes: polygon.holes?.length ?? 0,
    source: polygon.meta?.source ?? '-',
    locked: Boolean(polygon.meta?.locked),
  };
}

export const round1 = (value: number) => Math.round(value * 10) / 10;

export const fmtBox = (box: readonly number[]) => `[${box.map((value) => round1(value)).join(', ')}]`;

/**
 * Resolves a polygon reference: the exact id, or a unique prefix of at least 6 characters. Throws an Error whose
 * message lists the candidates when the prefix is ambiguous or unknown.
 */
export function resolvePolygonId(polygons: readonly AnnotationPolygon[], ref: string): AnnotationPolygon {
  const exact = polygons.find((polygon) => polygon.id === ref);
  if (exact) return exact;
  if (ref.length < 6) {
    throw new Error(`polygon id "${ref}" not found; a prefix must have at least 6 characters`);
  }
  const matches = polygons.filter((polygon) => polygon.id.startsWith(ref));
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new Error(`polygon id prefix "${ref}" is ambiguous (${matches.length} matches): ${listIds(matches)}`);
  }
  const near = polygons.filter((polygon) => polygon.id.startsWith(ref.slice(0, 6)));
  throw new Error(`polygon id "${ref}" not found${near.length ? `; ids starting with "${ref.slice(0, 6)}": ${listIds(near)}` : ''}`);
}

function listIds(polygons: readonly AnnotationPolygon[]): string {
  const shown = polygons.slice(0, 10).map((polygon) => `${polygon.id} (${polygon.label})`).join(', ');
  return polygons.length > 10 ? `${shown}, … ${polygons.length - 10} more` : shown;
}
