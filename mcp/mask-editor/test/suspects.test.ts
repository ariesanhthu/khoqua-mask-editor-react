import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AnnotationPolygon } from '@/types';
import { findSuspects, MAX_SUSPECT_ROWS } from '../src/suspects.ts';
import { rect, ring } from './fixtures.ts';

const image = { width: 200, height: 100 };
const poly = (id: string, label: string, points: Array<[number, number]>, meta: AnnotationPolygon['meta'] = { semantic: 'main_flesh_band' }): AnnotationPolygon => ({
  id, label, nodes: ring(points, id), meta,
});
const checksOf = (polygons: AnnotationPolygon[], options = {}) => findSuspects(polygons, image, options).rows;

test('clean polygons produce no rows', () => {
  assert.deepEqual(checksOf([rect('a', 'r1', 10, 10, 60, 60), rect('b', 'r2', 60, 10, 90, 60), rect('c', 'w1', 100, 10, 120, 30)]), []);
});

test('invalid_ring: fewer than 3 distinct vertices, or ~0 area (severity 3)', () => {
  const rows = checksOf([
    poly('two', 'r1', [[1, 1], [5, 5], [1, 1]]),
    poly('flat', 'r2', [[1, 1], [5, 5], [9, 9]]),
  ]);
  assert.deepEqual(rows.map((row) => [row.check, row.severity, row.ids[0]]), [['invalid_ring', 3, 'two'], ['invalid_ring', 3, 'flat']]);
  assert.match(rows[0].detail, /2 distinct vertices/);
  assert.match(rows[1].detail, /~0 area/);
});

test('self_intersection: crossing edges (severity 2) vs touching itself at a vertex (severity 1)', () => {
  const crossing = poly('x', 'r1', [[10, 10], [30, 30], [30, 10], [10, 50]]);
  // Two squares joined at the vertex (40,40): a typical vectorized-prelabel pinch point.
  const pinch = poly('p', 'r2', [[20, 20], [40, 20], [40, 40], [60, 40], [60, 60], [40, 60], [40, 40], [20, 40]]);
  const rows = checksOf([crossing, pinch], { checks: ['self_intersection'] });
  assert.equal(rows.length, 2);
  assert.deepEqual([rows[0].ids[0], rows[0].severity], ['x', 2]);
  assert.match(rows[0].detail, /edges cross/);
  assert.deepEqual([rows[1].ids[0], rows[1].severity], ['p', 1]);
  assert.match(rows[1].detail, /touches itself/);
});

test('tiny: area below min_area (default 20, configurable)', () => {
  const small = rect('s', 'w1', 10, 10, 14, 14);
  assert.deepEqual(checksOf([small]).map((row) => [row.check, row.detail]), [['tiny', 'area 16 px² < min_area 20']]);
  assert.deepEqual(checksOf([small], { minArea: 10 }), []);
});

test('out_of_bounds: vertices outside 0..width / 0..height', () => {
  const rows = checksOf([rect('o', 'r1', 190, 90, 205, 104)], { checks: ['out_of_bounds'] });
  assert.equal(rows.length, 1);
  assert.match(rows[0].detail, /3 vertex\/vertices outside 0\.\.200 × 0\.\.100/);
  assert.deepEqual(checksOf([rect('edge', 'r1', 0, 0, 200, 100)], { checks: ['out_of_bounds'] }), []);
});

test('duplicate (IoU > 0.9, severity 3) and overlap (> 5 % of the smaller, severity 2)', () => {
  const rows = checksOf([
    rect('a', 'r1', 10, 10, 60, 60),
    rect('a2', 'r1', 10, 10, 60, 61),
    rect('b', 'r2', 50, 10, 90, 60),
    rect('touch', 'r3', 90, 10, 120, 60),
  ], { checks: ['duplicate', 'overlap'] });
  assert.deepEqual(rows.map((row) => [row.check, row.severity, row.ids.join('+')]), [
    ['duplicate', 3, 'a+a2'],
    ['overlap', 2, 'a+b'],
    ['overlap', 2, 'a2+b'],
  ]);
  assert.match(rows[1].detail, /500 px² shared = 25 % of the smaller polygon/);
});

test('bad_label and kind_mismatch (severity 1)', () => {
  const rows = checksOf([
    rect('bad', 'main_flesh_band', 10, 10, 30, 30),
    rect('mismatch', 'w2', 40, 10, 60, 30, { semantic: 'main_flesh_band' }),
  ], { checks: ['bad_label', 'kind_mismatch'] });
  assert.deepEqual(rows.map((row) => [row.check, row.ids[0]]), [['bad_label', 'bad'], ['kind_mismatch', 'mismatch']]);
  assert.match(rows[1].detail, /label says wart but meta.semantic is main_flesh_band/);
});

test('hole_outside: a hole that leaves the outer ring', () => {
  const polygon = rect('h', 'r1', 10, 10, 60, 60);
  polygon.holes = [ring([[50, 20], [70, 20], [70, 30], [50, 30]], 'hole'), ring([[20, 20], [30, 20], [30, 30], [20, 30]], 'ok')];
  const rows = checksOf([polygon], { checks: ['hole_outside'] });
  assert.equal(rows.length, 1);
  assert.match(rows[0].detail, /hole 0 lies 100 px² outside the outer ring/);
});

test('rows are sorted worst first and capped at 200', () => {
  const many = Array.from({ length: 250 }, (_, index) => rect(`t${index}`, 'bad label', 1, 1, 3, 3));
  const result = findSuspects(many, image, { checks: ['tiny', 'bad_label'] });
  assert.equal(result.total, 500);
  assert.equal(result.truncated, true);
  assert.equal(result.rows.length, MAX_SUSPECT_ROWS);
  assert.ok(result.rows.every((row) => row.check === 'tiny'), 'severity 2 rows come before severity 1');
});

test('symmetric bow-tie (signed area 0, filled 3200 px²) is a self_intersection, not "~0 area"', () => {
  const rows = checksOf([poly("bow", "r3", [[10, 10], [90, 90], [90, 10], [10, 90]])]);
  assert.deepEqual(rows.map((row) => [row.check, row.severity, row.ids[0]]), [['self_intersection', 3, 'bow']]);
  assert.match(rows[0].detail, /edges cross/);
  assert.match(rows[0].detail, /3200/);
});
