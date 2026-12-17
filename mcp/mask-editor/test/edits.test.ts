import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AnnotationPolygon } from '@/types';
import { applyEdits, describeChange, EditError, type EditOp } from '../src/edits.ts';
import { polygonStats } from '../src/polygons.ts';
import { rect, ring, savedPolygons } from './fixtures.ts';

const ctx = { width: 200, height: 100 };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const json = (value: unknown) => JSON.stringify(value);
const byId = (polygons: AnnotationPolygon[], id: string) => polygons.find((polygon) => polygon.id === id)!;
const area = (polygon: AnnotationPolygon) => polygonStats(polygon).area;

function expectError(before: AnnotationPolygon[], edits: EditOp[], pattern: RegExp, index = 0) {
  assert.throws(() => applyEdits(before, edits, ctx), (error: unknown) => {
    assert.ok(error instanceof EditError, 'EditError expected');
    assert.equal(error.index, index);
    assert.match(error.message, pattern);
    return true;
  });
}

/** Every polygon not in `changed` keeps its exact JSON and relative order. */
function assertUntouched(before: AnnotationPolygon[], after: AnnotationPolygon[], changed: string[]) {
  const keptBefore = before.filter((polygon) => !changed.includes(polygon.id)).map(json);
  const keptAfter = after.filter((polygon) => before.some((item) => item.id === polygon.id) && !changed.includes(polygon.id)).map(json);
  assert.deepEqual(keptAfter, keptBefore);
}

test('create: default label from kind, semantic meta, UUID ids, appended last, others untouched', () => {
  const before = savedPolygons();
  const result = applyEdits(before, [{ op: 'create', kind: 'ridge', nodes: [[20, 70], [40, 70], [40, 90], [20, 90]] }], ctx);
  const created = result.after.at(-1)!;
  assert.equal(created.label, 'r3');
  assert.deepEqual(created.meta, { semantic: 'main_flesh_band', source: 'human' });
  assert.match(created.id, UUID);
  assert.ok(created.nodes.every((node) => UUID.test(node.id) && node.isAnchor === true));
  assert.deepEqual(created.nodes.map((node) => [node.x, node.y]), [[20, 70], [40, 70], [40, 90], [20, 90]]);
  assert.equal(result.after.length, 4);
  assertUntouched(before, result.after, []);
  assert.deepEqual(result.rows.map((row) => row.op), ['create']);
  assert.equal(result.rows[0].areaAfter, 400);
  assert.match(result.summary, /create r3/);
});

test('create: explicit label, wart default numbering, closing point dropped', () => {
  const result = applyEdits(savedPolygons(), [
    { op: 'create', label: 'w7', nodes: [[20, 70], [30, 70], [30, 80], [20, 70]] },
    { op: 'create', kind: 'wart', nodes: [[40, 70], [50, 70], [50, 80]] },
  ], ctx);
  assert.equal(result.after.at(-2)!.label, 'w7');
  assert.equal(result.after.at(-2)!.nodes.length, 3);
  assert.equal(result.after.at(-1)!.label, 'w8');
  assert.equal(result.after.at(-1)!.meta?.semantic, 'wart_flesh');
});

test('create: label / kind validation', () => {
  const nodes: Array<[number, number]> = [[20, 70], [40, 70], [40, 90]];
  expectError(savedPolygons(), [{ op: 'create', nodes }], /needs a label .* or a kind/);
  expectError(savedPolygons(), [{ op: 'create', label: 'x1', nodes }], /must look like r<n> or w<n>/);
  expectError(savedPolygons(), [{ op: 'create', label: 'R1', nodes }], /must look like/);
  expectError(savedPolygons(), [{ op: 'create', label: 'r0', nodes }], /must look like/);
  expectError(savedPolygons(), [{ op: 'create', label: 'r4', kind: 'wart', nodes }], /does not match kind wart/);
});

test('create: ring validation (distinct points, area, self-intersection)', () => {
  expectError(savedPolygons(), [{ op: 'create', kind: 'wart', nodes: [[1, 1], [5, 5], [1, 1], [5, 5]] }], /at least 3 distinct points/);
  expectError(savedPolygons(), [{ op: 'create', kind: 'wart', nodes: [[1, 1], [5, 5], [9, 9]] }], /zero area/);
  expectError(savedPolygons(), [{ op: 'create', kind: 'wart', nodes: [[0, 0], [10, 10], [10, 0], [0, 20]] }], /intersects itself/);
  // Symmetric bow-tie: signed area 0 but it fills pixels, so the reason is the crossing, not 'zero area'.
  expectError(savedPolygons(), [{ op: 'create', kind: 'wart', nodes: [[10, 10], [50, 50], [50, 10], [10, 50]] }], /intersects itself/);
});

test('create: vertices outside the image are clamped with a warning', () => {
  const result = applyEdits(savedPolygons(), [{ op: 'create', kind: 'ridge', nodes: [[-5, 70], [250, 70], [250, 120], [-5, 90]] }], ctx);
  assert.deepEqual(result.after.at(-1)!.nodes.map((node) => [node.x, node.y]), [[0, 70], [200, 70], [200, 100], [0, 90]]);
  assert.match(result.warnings[0], /4 vertex\/vertices were outside the image and were clamped into 0\.\.200 × 0\.\.100/);
});

test('create: holes must lie inside the outer ring', () => {
  const outer: Array<[number, number]> = [[20, 65], [60, 65], [60, 95], [20, 95]];
  const ok = applyEdits(savedPolygons(), [{ op: 'create', kind: 'ridge', nodes: outer, holes: [[[30, 70], [40, 70], [40, 80], [30, 80]]] }], ctx);
  assert.equal(ok.after.at(-1)!.holes!.length, 1);
  assert.equal(area(ok.after.at(-1)!), 1200 - 100);
  expectError(savedPolygons(), [{ op: 'create', kind: 'ridge', nodes: outer, holes: [[[50, 70], [70, 70], [70, 80], [50, 80]]] }], /hole 0 is not inside/);
});

test('replace: keeps id/label/semantic, reuses node ids at identical coordinates', () => {
  const before = savedPolygons();
  const result = applyEdits(before, [{ op: 'replace', id: 'main_1_frag_1_poly_10', nodes: [[70, 10], [130, 10], [130, 60], [70, 60]] }], ctx);
  const polygon = byId(result.after, 'main_1_frag_1_poly_10');
  assert.equal(polygon.label, 'r2');
  assert.equal(polygon.meta?.semantic, 'main_flesh_band');
  assert.equal(polygon.meta?.source, 'human');
  assert.equal(polygon.nodes[0].id, 'main_1_frag_1_poly_10_node_1');
  assert.equal(polygon.nodes[3].id, 'main_1_frag_1_poly_10_node_4');
  assert.match(polygon.nodes[1].id, UUID);
  assert.equal(result.after.indexOf(polygon), 1, 'order kept');
  assertUntouched(before, result.after, [polygon.id]);
  assert.equal(result.rows[0].op, 'modify');
});

test('add_region: union in place, unchanged vertices keep node id / isAnchor', () => {
  const before = savedPolygons();
  before[0].nodes[0].isAnchor = false;
  const result = applyEdits(before, [{ op: 'add_region', id: 'main_1_frag_1_poly_1', nodes: [[50, 20], [65, 20], [65, 40], [50, 40]] }], ctx);
  const polygon = result.after[0];
  assert.equal(polygon.id, 'main_1_frag_1_poly_1');
  assert.equal(polygon.label, 'r1');
  assert.equal(area(polygon), 2500 + 5 * 20);
  const corner = polygon.nodes.find((node) => node.x === 10 && node.y === 10)!;
  assert.equal(corner.id, 'main_1_frag_1_poly_1_node_1');
  assert.equal(corner.isAnchor, false);
  assert.equal(polygon.nodes.find((node) => node.x === 10 && node.y === 60)!.id, 'main_1_frag_1_poly_1_node_4');
  assertUntouched(before, result.after, [polygon.id]);
});

test('add_region: a region that does not touch the polygon is refused', () => {
  expectError(savedPolygons(), [{ op: 'add_region', id: 'main_1_frag_1_poly_1', nodes: [[10, 80], [20, 80], [20, 90], [10, 90]] }], /does not touch .*use create/);
});

test('subtract_region: inner region becomes a hole', () => {
  const result = applyEdits(savedPolygons(), [{ op: 'subtract_region', id: 'main_1_frag_1_poly_1', nodes: [[30, 30], [40, 30], [40, 40], [30, 40]] }], ctx);
  const polygon = result.after[0];
  assert.equal(polygon.holes!.length, 1);
  assert.equal(area(polygon), 2400);
  assert.equal(result.after.length, 3);
});

test('subtract_region split: largest keeps id/label, other piece gets the next free label and split meta', () => {
  const before = [
    rect('r1-a', 'r1', 0, 0, 5, 5),
    rect('r3-main', 'r3', 10, 10, 60, 60, { semantic: 'main_flesh_band', mainGroupId: 3, fragmentIndex: 2, source: 'model' }),
    rect('w2-a', 'w2', 150, 10, 160, 20),
  ];
  const result = applyEdits(before, [{ op: 'subtract_region', id: 'r3-main', nodes: [[25, 0], [35, 0], [35, 70], [25, 70]] }], ctx);
  assert.deepEqual(result.after.map((polygon) => polygon.label), ['r1', 'r3', 'r4', 'w2']);
  const kept = result.after[1];
  const piece = result.after[2];
  assert.equal(kept.id, 'r3-main');
  assert.equal(area(kept), 25 * 50);
  assert.equal(area(piece), 15 * 50);
  assert.deepEqual(kept.meta, { semantic: 'main_flesh_band', mainGroupId: 3, fragmentIndex: 2, source: 'human' });
  assert.deepEqual(piece.meta, { semantic: 'main_flesh_band', fragmentIndex: 2, source: 'human' });
  assert.match(piece.id, UUID);
  // Original corners stay with their node ids in whichever piece holds them.
  assert.equal(kept.nodes.find((node) => node.x === 60 && node.y === 10)!.id, 'r3-main_node_2');
  assert.equal(piece.nodes.find((node) => node.x === 10 && node.y === 10)!.id, 'r3-main_node_1');
  assertUntouched(before, result.after, ['r3-main']);
  assert.deepEqual(result.rows.map((row) => row.op), ['modify', 'split']);
  assert.match(result.rows[1].notes.join(' '), /split from r3/);
  assert.match(result.summary, /r3 → split into r3 \+ r4/);
});

test('subtract_region: wart split uses the next free w label', () => {
  const before = [rect('w-a', 'w1', 10, 10, 50, 30), rect('w-b', 'w5', 100, 10, 110, 20)];
  const result = applyEdits(before, [{ op: 'subtract_region', id: 'w-a', nodes: [[20, 0], [25, 0], [25, 40], [20, 40]] }], ctx);
  assert.deepEqual(result.after.map((polygon) => polygon.label), ['w1', 'w6', 'w5']);
  assert.equal(result.after[1].meta?.semantic, 'wart_flesh');
});

test('subtract_region: no overlap or full cover is refused', () => {
  expectError(savedPolygons(), [{ op: 'subtract_region', id: 'wart_3_poly_1', nodes: [[0, 80], [10, 80], [10, 90]] }], /does not overlap/);
  expectError(savedPolygons(), [{ op: 'subtract_region', id: 'wart_3_poly_1', nodes: [[130, 0], [170, 0], [170, 50], [130, 50]] }], /use delete/);
});

test('merge: touching polygons become one, first id kept, shared vertices keep ids, label override', () => {
  const before = [rect('a-left', 'r1', 10, 10, 60, 60), rect('b-right', 'r2', 60, 10, 90, 60), rect('c-far', 'w1', 150, 10, 160, 20)];
  const result = applyEdits(before, [{ op: 'merge', ids: ['a-left', 'b-right'], label: 'r5' }], ctx);
  assert.equal(result.after.length, 2);
  const merged = result.after[0];
  assert.equal(merged.id, 'a-left');
  assert.equal(merged.label, 'r5');
  assert.equal(area(merged), 80 * 50);
  assert.equal(merged.nodes.find((node) => node.x === 90 && node.y === 60)!.id, 'b-right_node_3');
  assert.equal(merged.nodes.find((node) => node.x === 10 && node.y === 10)!.id, 'a-left_node_1');
  assert.deepEqual(result.removedIds, ['b-right']);
  assert.deepEqual(result.rows.map((row) => row.op), ['modify', 'delete']);
  assertUntouched(before, result.after, ['a-left', 'b-right']);
});

test('merge: separate polygons and duplicate ids are refused', () => {
  expectError(savedPolygons(), [{ op: 'merge', ids: ['main_1_frag_1_poly_1', 'main_1_frag_1_poly_10'] }], /do not form one piece/);
  expectError(savedPolygons(), [{ op: 'merge', ids: ['wart_3_poly_1', 'wart_3'] }], /different polygons/);
});

test('relabel: label and meta.semantic change, geometry untouched', () => {
  const before = savedPolygons();
  const result = applyEdits(before, [{ op: 'relabel', id: 'main_1_frag_1_poly_10', label: 'w9' }], ctx);
  const polygon = result.after[1];
  assert.equal(polygon.label, 'w9');
  assert.deepEqual(polygon.meta, { semantic: 'wart_flesh', source: 'human' });
  assert.equal(json(polygon.nodes), json(before[1].nodes));
  assert.equal(result.rows[0].op, 'relabel');
  expectError(before, [{ op: 'relabel', id: 'main_1_frag_1_poly_10', label: 'ridge' }], /must look like/);
});

test('remove_hole and delete', () => {
  const holed = rect('h', 'r1', 10, 10, 60, 60);
  holed.holes = [ring([[20, 20], [30, 20], [30, 30], [20, 30]], 'hole')];
  const removed = applyEdits([holed], [{ op: 'remove_hole', id: 'h', hole_index: 0 }], ctx);
  assert.equal('holes' in removed.after[0], false);
  assert.equal(area(removed.after[0]), 2500);
  expectError([holed], [{ op: 'remove_hole', id: 'h', hole_index: 1 }], /has 1 hole\(s\); hole_index 1 does not exist/);

  const before = savedPolygons();
  const deleted = applyEdits(before, [{ op: 'delete', id: 'wart_3' }], ctx);
  assert.equal(deleted.after.length, 2);
  assert.deepEqual(deleted.rows.map((row) => [row.op, row.labelBefore]), [['delete', 'w1']]);
  assertUntouched(before, deleted.after, ['wart_3_poly_1']);
});

test('locked polygons (meta.locked) cannot be changed', () => {
  const before = savedPolygons();
  before[0].meta = { ...before[0].meta, locked: true };
  expectError(before, [{ op: 'delete', id: 'main_1_frag_1_poly_1' }], /locked in the editor/);
  expectError(before, [{ op: 'relabel', id: 'main_1_frag_1_poly_1', label: 'r9' }], /locked/);
});

test('one invalid edit rejects the whole plan and reports its index', () => {
  expectError(savedPolygons(), [
    { op: 'delete', id: 'wart_3_poly_1' },
    { op: 'relabel', id: 'nope-nope', label: 'r1' },
  ], /edit #1: polygon id "nope-nope" not found/, 1);
});

test('edits that change nothing are refused', () => {
  const before = [rect('a', 'r1', 0, 0, 10, 10, { semantic: 'main_flesh_band', source: 'human' })];
  expectError(before, [{ op: 'relabel', id: 'a', label: 'r1' }], /change nothing/);
});

test('new overlap with another polygon is a warning, not an error', () => {
  const result = applyEdits(savedPolygons(), [{ op: 'create', kind: 'wart', nodes: [[20, 20], [50, 20], [50, 50], [20, 50]] }], ctx);
  assert.equal(result.after.length, 4);
  assert.ok(result.warnings.some((warning) => /overlaps r1 \(main_1_frag_1_poly_1\) by 900 px²/.test(warning)), result.warnings.join('\n'));
});

test('describeChange (used by undo) reverses a change into the opposite table', () => {
  const before = savedPolygons();
  const forward = applyEdits(before, [{ op: 'delete', id: 'wart_3_poly_1' }, { op: 'relabel', id: 'main_1_frag_1_poly_1', label: 'r8' }], ctx);
  const back = describeChange(forward.after, before);
  assert.deepEqual(back.after.map(json), before.map(json));
  assert.deepEqual(back.rows.map((row) => row.op).sort(), ['create', 'relabel']);
});

test('subtract_region on a self-touching polygon warns that it also splits at the pinch point', () => {
  // Two squares joined at (40,40), stored as one self-touching ring (common in vectorized prelabels).
  const pinch: AnnotationPolygon = {
    id: 'pinch-poly', label: 'r2', meta: { semantic: 'main_flesh_band', source: 'model' },
    nodes: ring([[20, 20], [40, 20], [40, 40], [60, 40], [60, 60], [40, 60], [40, 40], [20, 40]], 'pinch'),
  };
  const result = applyEdits([pinch], [{ op: 'subtract_region', id: 'pinch-poly', nodes: [[20, 20], [25, 20], [25, 25], [20, 25]] }], ctx);
  assert.deepEqual(result.after.map((polygon) => polygon.label), ['r2', 'r3']);
  assert.match(result.warnings[0], /touches itself and clips as 2 parts; subtracting also splits it/);
  expectError([pinch], [{ op: 'add_region', id: 'pinch-poly', nodes: [[60, 50], [70, 50], [70, 55], [60, 55]] }], /touches itself and clips as 2 parts; the region must join them/);
});
