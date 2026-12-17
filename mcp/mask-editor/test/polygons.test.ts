import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { EditorBootstrap } from '@/types';
import { currentPolygons, polygonStats, resolvePolygonId } from '../src/polygons.ts';
import { emptyFile, prelabelFile, rasterFile, rect, savedFile, savedPolygons } from './fixtures.ts';
import type { FakeFile } from './fake-app.ts';

const boot = (file: FakeFile) => ({ annotation: file.annotation, prelabelOperations: file.prelabelOperations }) as Pick<EditorBootstrap, 'annotation' | 'prelabelOperations'>;

test('source: saved annotation whose last op is POLYGON_SET', () => {
  const result = currentPolygons(boot(savedFile()));
  assert.equal(result.source, 'saved');
  assert.equal(result.editable, true);
  assert.deepEqual(result.polygons, savedPolygons());
});

test('source: prelabel when there is no annotation', () => {
  const result = currentPolygons(boot(prelabelFile()));
  assert.equal(result.source, 'prelabel');
  assert.equal(result.polygons.length, 1);
  assert.equal(result.editable, true);
});

test('source: prelabel ignored once an annotation exists (mirrors createServerSeed)', () => {
  const file = savedFile();
  file.prelabelOperations = prelabelFile().prelabelOperations;
  assert.equal(currentPolygons(boot(file)).source, 'saved');
});

test('source: raster for brush operations, RESET_TO_PREDICTION, stale POLYGON_SET or a stored PNG', () => {
  assert.equal(currentPolygons(boot(rasterFile())).source, 'raster');
  assert.equal(currentPolygons(boot(rasterFile())).editable, false);
  assert.match(currentPolygons(boot(rasterFile())).reason!, /editor/);

  const reset = savedFile();
  reset.annotation!.segmentation.maskOperations = [{ type: 'RESET_TO_PREDICTION' }];
  assert.equal(currentPolygons(boot(reset)).source, 'raster');

  const stale = savedFile();
  stale.annotation!.segmentation.maskOperations = [
    { type: 'POLYGON_SET', polygons: savedPolygons() },
    { id: 'b', revision: 1, type: 'BRUSH_ERASE', radius: 3, points: [], bounds: { left: 0, top: 0, right: 1, bottom: 1 } },
  ];
  const staleResult = currentPolygons(boot(stale));
  assert.equal(staleResult.source, 'raster');
  assert.deepEqual(staleResult.polygons, []);

  const png = savedFile();
  png.annotation!.segmentation.maskOperations = undefined;
  png.annotation!.segmentation.maskStorageKey = 'masks/x.png';
  assert.equal(currentPolygons(boot(png)).source, 'raster');
});

test('source: none when there are no operations at all (editable, empty list)', () => {
  const result = currentPolygons(boot(emptyFile()));
  assert.deepEqual(result, { source: 'none', polygons: [], editable: true });
  const savedEmpty = savedFile();
  savedEmpty.annotation!.segmentation.maskOperations = [];
  assert.equal(currentPolygons(boot(savedEmpty)).source, 'none');
});

test('polygon ids: exact id wins over a longer id with the same prefix', () => {
  const polygons = savedPolygons();
  assert.equal(resolvePolygonId(polygons, 'main_1_frag_1_poly_1').label, 'r1');
  assert.equal(resolvePolygonId(polygons, 'main_1_frag_1_poly_10').label, 'r2');
});

test('polygon ids: unique prefix of ≥ 6 characters', () => {
  assert.equal(resolvePolygonId(savedPolygons(), 'wart_3').label, 'w1');
});

test('polygon ids: ambiguous prefix lists the candidates', () => {
  assert.throws(() => resolvePolygonId(savedPolygons(), 'main_1_frag'), (error: Error) => {
    assert.match(error.message, /ambiguous \(2 matches\)/);
    assert.match(error.message, /main_1_frag_1_poly_1 \(r1\)/);
    assert.match(error.message, /main_1_frag_1_poly_10 \(r2\)/);
    return true;
  });
});

test('polygon ids: unknown and too-short prefixes are errors', () => {
  assert.throws(() => resolvePolygonId(savedPolygons(), 'main_9'), /not found/);
  assert.throws(() => resolvePolygonId(savedPolygons(), 'main_1_x'), /not found; ids starting with "main_1"/);
  assert.throws(() => resolvePolygonId(savedPolygons(), 'wart'), /at least 6 characters/);
});

test('polygon stats: area minus holes, bbox, vertices, kind', () => {
  const polygon = rect('a', 'w4', 0, 0, 10, 10);
  polygon.holes = [[{ id: 'h1', x: 2, y: 2 }, { id: 'h2', x: 4, y: 2 }, { id: 'h3', x: 4, y: 4 }, { id: 'h4', x: 2, y: 4 }]];
  const stats = polygonStats(polygon);
  assert.equal(stats.area, 96);
  assert.deepEqual(stats.bbox, [0, 0, 10, 10]);
  assert.equal(stats.vertices, 8);
  assert.equal(stats.holes, 1);
  assert.equal(stats.kind, 'wart');
  assert.equal(polygonStats(rect('b', 'foo', 0, 0, 1, 1, {})).kind, 'unknown');
});
