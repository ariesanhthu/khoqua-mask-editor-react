import type { AnnotationPolygon, AnnotationPolygonMeta } from '@/types';
import type { FakeFile } from './fake-app.ts';

export function rect(
  id: string,
  label: string,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  meta: AnnotationPolygonMeta = { semantic: label.startsWith('w') ? 'wart_flesh' : 'main_flesh_band', source: 'model' },
): AnnotationPolygon {
  return {
    id,
    label,
    nodes: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y], index) => ({ id: `${id}_node_${index + 1}`, x, y })),
    meta,
  };
}

export function ring(points: Array<[number, number]>, prefix: string) {
  return points.map(([x, y], index) => ({ id: `${prefix}_${index + 1}`, x, y }));
}

export const WART_POINTS = { state: 'ANNOTATED' as const, points: [{ id: 'wp1', x: 12, y: 14 }, { id: 'wp2', x: 150, y: 60 }] };
export const LEGACY_BREAKPOINTS = { state: 'ANNOTATED' as const, points: [{ id: 'bp1', x: 3, y: 4 }] };

/** Saved annotation (REVIEW, revision 3) with three polygons, wart points and legacy breakpoints. */
export function savedPolygons(): AnnotationPolygon[] {
  return [
    rect('main_1_frag_1_poly_1', 'r1', 10, 10, 60, 60),
    rect('main_1_frag_1_poly_10', 'r2', 70, 10, 120, 60),
    rect('wart_3_poly_1', 'w1', 140, 20, 160, 40),
  ];
}

export function savedFile(id = 'f-saved'): FakeFile {
  return {
    id,
    projectId: 'p1',
    externalKey: `${id}.jpg`,
    width: 200,
    height: 100,
    latestRevision: 3,
    state: 'REVIEW',
    annotation: {
      datasetFileId: id,
      revision: 3,
      segmentation: {
        sourcePredictionDriveFileId: 'pred',
        humanAction: 'MODIFIED',
        wartPoints: WART_POINTS,
        maskOperations: [{ type: 'POLYGON_SET', polygons: savedPolygons() }],
      },
      breakpoints: LEGACY_BREAKPOINTS,
      lastEditedBy: 'u-human',
      updatedAt: '2026-12-16T10:00:00.000Z',
      status: 'REVIEW',
    },
    lock: null,
  };
}

export function prelabelFile(id = 'f-prelabel'): FakeFile {
  return {
    id, projectId: 'p1', externalKey: `${id}.jpg`, width: 200, height: 100, latestRevision: 0, state: 'UNSTARTED',
    annotation: null,
    prelabelOperations: [{ type: 'POLYGON_SET', polygons: [rect('main_1_frag_1_poly_1', 'r1', 20, 20, 80, 80)] }],
    lock: null,
  };
}

export function rasterFile(id = 'f-raster'): FakeFile {
  return {
    id, projectId: 'p1', externalKey: `${id}.jpg`, width: 200, height: 100, latestRevision: 2, state: 'DRAFT',
    annotation: {
      datasetFileId: id, revision: 2,
      segmentation: {
        sourcePredictionDriveFileId: 'pred', humanAction: 'MODIFIED',
        maskOperations: [{ id: 'b1', revision: 1, type: 'BRUSH_ADD', radius: 5, points: [{ x: 5, y: 5 }], bounds: { left: 0, top: 0, right: 10, bottom: 10 } }],
      },
      breakpoints: { state: 'NOT_ANNOTATED', points: [] },
      lastEditedBy: 'u-human', updatedAt: '2026-12-15T10:00:00.000Z', status: 'DRAFT',
    },
    lock: null,
  };
}

export function emptyFile(id = 'f-empty'): FakeFile {
  return { id, projectId: 'p1', externalKey: `${id}.jpg`, width: 200, height: 100, latestRevision: 0, state: 'UNSTARTED', annotation: null, lock: null };
}
