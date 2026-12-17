import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import type { AnnotationPolygon, SaveDraftRequest } from '@/types';
import { ApiClient } from '../src/api-client.ts';
import { loadConfig, parseEnvFile, remoteWriteBlockReason, type Config } from '../src/config.ts';
import { PlanStore } from '../src/plans.ts';
import { createTools, errorResult, schemas, type ToolName, type ToolResult } from '../src/tools.ts';
import { WriteLog } from '../src/write-log.ts';
import { AGENT, FakeApp, HUMAN, type FakeFile } from './fake-app.ts';
import { emptyFile, LEGACY_BREAKPOINTS, prelabelFile, rasterFile, savedFile, savedPolygons, WART_POINTS } from './fixtures.ts';

const FORBIDDEN = /\/(review|done|seed|export|sync-drive|heartbeat|upload-chunks|versions|mask)(\/|$|\?)/;
const SUBTRACT_SPLIT = { op: 'subtract_region', id: 'main_1_frag_1_poly_1', nodes: [[30, 0], [40, 0], [40, 70], [30, 70]] };

interface Env {
  app: FakeApp;
  config: Config;
  log: WriteLog;
  plans: PlanStore;
  outputs: string[];
  call: (name: ToolName, args: Record<string, unknown>) => Promise<ToolResult>;
  close: () => Promise<void>;
}

async function setup(options: { files?: FakeFile[]; config?: Partial<Config>; plans?: PlanStore } = {}): Promise<Env> {
  const app = new FakeApp();
  const url = await app.start();
  for (const file of options.files ?? [savedFile(), prelabelFile(), rasterFile(), emptyFile()]) app.addFile(file);
  const stateDir = await mkdtemp(path.join(tmpdir(), 'mask-editor-mcp-test-'));
  const config: Config = {
    baseUrl: url, username: AGENT.displayName, password: AGENT.password, allowRemoteWrites: false, stateDir, problems: [],
    ...options.config,
  };
  const api = new ApiClient(config);
  const log = new WriteLog(stateDir);
  const plans = options.plans ?? new PlanStore();
  const tools = createTools({ config, api, plans, log });
  const outputs: string[] = [];
  const call = async (name: ToolName, args: Record<string, unknown>) => {
    let result: ToolResult;
    try {
      const parsed = schemas[name].parse(args);
      result = await (tools[name] as (input: unknown) => Promise<ToolResult>)(parsed);
    } catch (error) {
      result = errorResult(error);
    }
    for (const item of result.content) outputs.push(item.type === 'text' ? item.text : item.data);
    return result;
  };
  const close = async () => {
    await app.stop();
    // Safety invariants checked after every flow: no secret in any tool output or in the write log,
    // and no review / done / seed / export / Drive / heartbeat route was ever called.
    const logText = existsSync(log.file) ? await readFile(log.file, 'utf8') : '';
    for (const secret of [AGENT.password, HUMAN.password, ...app.issuedSecrets]) {
      for (const output of outputs) assert.ok(!output.includes(secret), 'a secret leaked into a tool result');
      assert.ok(!logText.includes(secret), 'a secret leaked into the write log');
    }
    assert.deepEqual(app.requests.filter((request) => FORBIDDEN.test(request.path)).map((request) => request.path), []);
    await rm(stateDir, { recursive: true, force: true });
  };
  return { app, config, log, plans, outputs, call, close };
}

const textOf = (result: ToolResult) => result.content.filter((item) => item.type === 'text').map((item) => (item as { text: string }).text).join('\n');
const planIdOf = (result: ToolResult) => {
  const match = /plan_id: (\S+)/.exec(textOf(result));
  assert.ok(match, `no plan_id in: ${textOf(result)}`);
  return match[1];
};
const writeIdOf = (result: ToolResult) => /write_id: (\S+)/.exec(textOf(result))![1];
const savedPolygonsOf = (file: FakeFile): AnnotationPolygon[] => {
  const last = file.annotation!.segmentation.maskOperations!.at(-1)!;
  assert.equal(last.type, 'POLYGON_SET');
  return (last as { polygons: AnnotationPolygon[] }).polygons;
};

// ─── Read tools ─────────────────────────────────────────

test('read tools: projects, files, file_info for each polygon source', async () => {
  const env = await setup();
  try {
    assert.match(textOf(await env.call('mask_list_projects', {})), /p1\s+\| Khổ qua demo/);
    const files = textOf(await env.call('mask_list_files', { project_id: 'p1', annotation_state: 'REVIEW,DRAFT' }));
    assert.match(files, /page 1\/1 · 2 of 2 file\(s\)/);
    assert.match(files, /f-saved .*REVIEW .*3 .*Nhóm 1 \(g1\) .*free .*Thu/);

    const saved = textOf(await env.call('mask_file_info', { file_id: 'f-saved' }));
    assert.match(saved, /image: 200 × 100 px/);
    assert.match(saved, /state: REVIEW · revision 3 · last edited by Thu/);
    assert.match(saved, /lock: free/);
    assert.match(saved, /polygon source: saved \(3 polygon\(s\)\)/);
    assert.match(saved, /editable: yes/);
    assert.match(saved, /wart points: 2/);
    assert.match(saved, /main_1_frag_1_poly_10 +\| r2 +\| ridge +\| 2500 +\| \[70, 10, 120, 60\] +\| 4 +\| 0 +\| model/);

    assert.match(textOf(await env.call('mask_file_info', { file_id: 'f-prelabel' })), /polygon source: prelabel \(1 polygon/);
    const raster = textOf(await env.call('mask_file_info', { file_id: 'f-raster' }));
    assert.match(raster, /polygon source: raster/);
    assert.match(raster, /editable: no — the saved mask is a raster/);
    const empty = textOf(await env.call('mask_file_info', { file_id: 'f-empty' }));
    assert.match(empty, /polygon source: none \(0 polygon/);
    assert.match(empty, /prediction raster/);

    const missing = await env.call('mask_file_info', { file_id: 'nope' });
    assert.equal(missing.isError, true);
    assert.match(textOf(missing), /^Error: FILE_NOT_FOUND \(HTTP 404\).*\nNext: check the file id with mask_list_files/);
  } finally {
    await env.close();
  }
});

test('read tools: get_polygons, find_suspects, view (JPEG + crop math, image cached)', async () => {
  const env = await setup();
  try {
    const polygons = JSON.parse(textOf(await env.call('mask_get_polygons', { file_id: 'f-saved', polygon_ids: ['wart_3', 'main_1_frag_1_poly_1'] })).split('\n')[0]);
    assert.equal(polygons.revision, 3);
    assert.deepEqual(polygons.polygons[0].nodes, [[140, 20], [160, 20], [160, 40], [140, 40]]);
    assert.equal(polygons.polygons[1].label, 'r1');
    const capped = textOf(await env.call('mask_get_polygons', { file_id: 'f-saved', polygon_ids: ['wart_3'], max_vertices: 3 }));
    assert.match(capped, /"too_many_vertices":4/);
    assert.doesNotMatch(capped, /"nodes"/);
    const ambiguous = await env.call('mask_get_polygons', { file_id: 'f-saved', polygon_ids: ['main_1'] });
    assert.equal(ambiguous.isError, true);
    assert.match(textOf(ambiguous), /ambiguous \(2 matches\)/);

    assert.match(textOf(await env.call('mask_find_suspects', { file_id: 'f-saved' })), /^0 suspect row\(s\) over 3 polygon\(s\) — annotations only: view each one with mask_view/);
    assert.equal((await env.call('mask_find_suspects', { file_id: 'f-raster' })).isError, true);

    const full = await env.call('mask_view', { file_id: 'f-saved' });
    assert.equal(full.content[0].type, 'image');
    const image = full.content[0] as { data: string; mimeType: string };
    assert.equal(image.mimeType, 'image/jpeg');
    const meta = await sharp(Buffer.from(image.data, 'base64')).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height], ['jpeg', 800, 400]);
    assert.match(textOf(full), /crop \[0, 0, 200, 100\] · scale 4/);
    assert.match(textOf(full), /#1 +\| main_1_frag_1_poly_1 +\| r1/);

    const crop = await env.call('mask_view', { file_id: 'f-saved', crop_polygon_id: 'wart_3', pad: 10, max_side: 256, style: 'outline' });
    assert.match(textOf(crop), /crop \[130, 10, 170, 50\] · scale 4 · output 160×160 · style outline/);
    assert.match(textOf(crop), /original x = 130 \+ image_x \/ 4/);
    assert.equal(env.app.calls('GET', /assets\/image/).length, 1, 'original image fetched once, then cached');

    assert.equal(schemas.mask_view.safeParse({ file_id: 'f', unexpected: 1 }).success, false, 'unknown keys are rejected');
  } finally {
    await env.close();
  }
});

// ─── Apply ──────────────────────────────────────────────

test('apply: one POLYGON_SET, wart points + legacy breakpoints preserved, untouched polygons byte-identical, lock released, logged', async () => {
  const env = await setup();
  try {
    const plan = await env.call('mask_plan_edits', { file_id: 'f-saved', edits: [SUBTRACT_SPLIT], preview_image: true });
    const planText = textOf(plan);
    assert.equal(plan.isError, undefined);
    assert.match(planText, /status REVIEW → DRAFT/);
    assert.match(planText, /2 wart point\(s\) present: preserved unchanged/);
    assert.match(planText, /subtract_region r1 → split into r1 \+ r3/);
    assert.equal(plan.content.filter((item) => item.type === 'image').length, 1, 'preview image');
    assert.equal(env.app.calls('POST', /lock$/).length, 0, 'planning takes no lock');

    const applied = await env.call('mask_apply_plan', { plan_id: planIdOf(plan) });
    assert.equal(applied.isError, undefined, textOf(applied));
    assert.match(textOf(applied), /WROTE revision 4 \(was 3\)/);
    assert.match(textOf(applied), /state: DRAFT \(was REVIEW\)/);
    assert.match(textOf(applied), /edit lock released/);
    assert.match(textOf(applied), /must reopen it/);

    const writes = env.app.requests.filter((request) => request.method !== 'GET');
    assert.deepEqual(writes.map((request) => `${request.method} ${request.path}`), [
      'POST /api/auth/login', 'POST /api/files/f-saved/lock', 'PATCH /api/files/f-saved/annotation', 'DELETE /api/files/f-saved/lock',
    ]);
    const patch = env.app.calls('PATCH', /annotation$/)[0];
    assert.ok(patch.headers['x-annotation-lock-token'], 'lock token header sent');
    assert.match(String(patch.headers.cookie), /^auth-token=/);
    const body = patch.body as SaveDraftRequest;
    assert.equal(body.baseRevision, 3);
    assert.equal(body.segmentation.humanAction, 'MODIFIED');
    assert.deepEqual(body.segmentation.wartPoints, WART_POINTS);
    assert.deepEqual(body.breakpoints, LEGACY_BREAKPOINTS);
    assert.equal('newVersion' in body, false);
    assert.equal(body.segmentation.maskOperations!.length, 1);
    const sent = (body.segmentation.maskOperations![0] as { type: string; polygons: AnnotationPolygon[] });
    assert.equal(sent.type, 'POLYGON_SET');
    assert.deepEqual(sent.polygons.map((polygon) => polygon.label), ['r1', 'r3', 'r2', 'w1']);
    const original = savedPolygons();
    assert.equal(JSON.stringify(sent.polygons[2]), JSON.stringify(original[1]), 'r2 byte-identical');
    assert.equal(JSON.stringify(sent.polygons[3]), JSON.stringify(original[2]), 'w1 byte-identical');

    const file = env.app.files.get('f-saved')!;
    assert.equal(file.lock, null, 'lock released');
    assert.equal(file.state, 'DRAFT');
    assert.deepEqual(file.annotation!.segmentation.wartPoints, WART_POINTS);

    const log = env.log.list();
    assert.equal(log.length, 1);
    assert.deepEqual([log[0].revision_before, log[0].revision_after, log[0].file_id], [3, 4, 'f-saved']);
    const entry = env.log.entries()[0];
    assert.deepEqual(entry.user, { id: AGENT.id, displayName: AGENT.displayName });
    assert.deepEqual(entry.polygons_before, original);
    assert.equal(entry.state_before, 'REVIEW');
    assert.match(textOf(await env.call('mask_file_info', { file_id: 'f-saved' })), /revision 4[\s\S]*source: saved \(4 polygon/);
  } finally {
    await env.close();
  }
});

test('apply on a prelabel image: no wartPoints sent, default breakpoints, UNSTARTED → DRAFT', async () => {
  const env = await setup();
  try {
    const plan = await env.call('mask_plan_edits', { file_id: 'f-prelabel', edits: [{ op: 'relabel', id: 'main_1_frag_1_poly_1', label: 'r2' }] });
    assert.match(textOf(plan), /first save of this image: the prelabel becomes a saved annotation/);
    assert.equal((await env.call('mask_apply_plan', { plan_id: planIdOf(plan) })).isError, undefined);
    const body = env.app.calls('PATCH', /annotation$/)[0].body as SaveDraftRequest;
    assert.equal(body.baseRevision, 0);
    assert.equal('wartPoints' in body.segmentation, false);
    assert.deepEqual(body.breakpoints, { state: 'NOT_ANNOTATED', points: [] });
    assert.equal(env.app.files.get('f-prelabel')!.state, 'DRAFT');
  } finally {
    await env.close();
  }
});

test('apply refuses when another account has the file open (no lock request, nothing written)', async () => {
  const env = await setup();
  try {
    const file = env.app.files.get('f-saved')!;
    file.lock = { userId: HUMAN.id, displayName: HUMAN.displayName, token: 'human-lock-token-1', expiresAt: new Date(Date.now() + 60_000).toISOString() };
    const plan = await env.call('mask_plan_edits', { file_id: 'f-saved', edits: [{ op: 'delete', id: 'wart_3' }] });
    assert.match(textOf(plan), /open right now by Thu: apply will refuse/);
    const applied = await env.call('mask_apply_plan', { plan_id: planIdOf(plan) });
    assert.equal(applied.isError, true);
    assert.match(textOf(applied), /refused: the file is locked by Thu until .*never takes over a lock/);
    assert.equal(env.app.calls('POST', /lock$/).length, 0);
    assert.equal(env.app.calls('PATCH', /annotation$/).length, 0);
    assert.equal(file.lock?.token, 'human-lock-token-1', 'human lock untouched');
  } finally {
    await env.close();
  }
});

test('apply refuses when THIS account has the file open in another session (lockedBySelf): no takeover', async () => {
  const env = await setup();
  try {
    const file = env.app.files.get('f-saved')!;
    file.lock = { userId: AGENT.id, displayName: AGENT.displayName, token: 'other-session-token-1', expiresAt: new Date(Date.now() + 60_000).toISOString() };
    const plan = await env.call('mask_plan_edits', { file_id: 'f-saved', edits: [{ op: 'delete', id: 'wart_3' }] });
    const applied = await env.call('mask_apply_plan', { plan_id: planIdOf(plan) });
    assert.equal(applied.isError, true);
    assert.match(textOf(applied), /locked by THIS account in another session/);
    assert.equal(env.app.calls('POST', /lock$/).length, 0);
    assert.equal(file.lock?.token, 'other-session-token-1');
  } finally {
    await env.close();
  }
});

test('apply refuses after revision drift or polygon drift (checked before any lock)', async () => {
  const env = await setup();
  try {
    const first = await env.call('mask_plan_edits', { file_id: 'f-saved', edits: [{ op: 'delete', id: 'wart_3' }] });
    env.app.bumpRevision('f-saved');
    const drift = await env.call('mask_apply_plan', { plan_id: planIdOf(first) });
    assert.equal(drift.isError, true);
    assert.match(textOf(drift), /changed since the plan \(revision 4, plan base 3\)/);

    const second = await env.call('mask_plan_edits', { file_id: 'f-saved', edits: [{ op: 'delete', id: 'wart_3' }] });
    const file = env.app.files.get('f-saved')!;
    savedPolygonsOf(file)[0].label = 'r9';
    const polygonDrift = await env.call('mask_apply_plan', { plan_id: planIdOf(second) });
    assert.equal(polygonDrift.isError, true);
    assert.match(textOf(polygonDrift), /changed since the plan/);
    assert.equal(env.app.calls('POST', /lock$/).length, 0);
  } finally {
    await env.close();
  }
});

test('apply: lock race outcomes (423, takenOver, moved base revision) — released, nothing written', async () => {
  const env = await setup();
  try {
    const plan = () => env.call('mask_plan_edits', { file_id: 'f-saved', edits: [{ op: 'delete', id: 'wart_3' }] });
    env.app.hooks.lock = () => ({ status: 423, body: { code: 'FILE_LOCKED', message: 'locked', lockedBy: { userId: HUMAN.id, displayName: 'Thu' }, expiresAt: '2026-12-17T10:05:00.000Z' } });
    const denied = await env.call('mask_apply_plan', { plan_id: planIdOf(await plan()) });
    assert.match(textOf(denied), /opened by Thu \(until 2026-12-17T10:05:00.000Z\) just now/);
    assert.equal(env.app.calls('DELETE', /lock$/).length, 0, 'no token, nothing to release');

    const grant = (overrides: Record<string, unknown>) => (file: FakeFile) => {
      const token = `lock.race-${env.app.issuedSecrets.length}-abcdef`;
      env.app.issuedSecrets.push(token);
      file.lock = { userId: AGENT.id, displayName: AGENT.displayName, token, expiresAt: new Date(Date.now() + 60_000).toISOString() };
      return { status: 200, body: { sessionId: 's', lockToken: token, expiresAt: file.lock.expiresAt, baseRevision: 3, takenOver: false, ...overrides } };
    };
    env.app.hooks.lock = grant({ takenOver: true });
    const taken = await env.call('mask_apply_plan', { plan_id: planIdOf(await plan()) });
    assert.equal(taken.isError, true);
    assert.match(textOf(taken), /another session of this same account opened the file/);
    assert.equal(env.app.calls('DELETE', /lock$/).length, 1);
    assert.equal(env.app.files.get('f-saved')!.lock, null, 'released at once');

    env.app.hooks.lock = grant({ baseRevision: 99 });
    const moved = await env.call('mask_apply_plan', { plan_id: planIdOf(await plan()) });
    assert.match(textOf(moved), /server revision is 99, the plan base is 3/);
    assert.equal(env.app.calls('DELETE', /lock$/).length, 2);
    assert.equal(env.app.calls('PATCH', /annotation$/).length, 0);
  } finally {
    await env.close();
  }
});

test('apply: PATCH failures are mapped and the lock is always released (also when release fails)', async () => {
  const env = await setup();
  try {
    const plan = async () => planIdOf(await env.call('mask_plan_edits', { file_id: 'f-saved', edits: [{ op: 'delete', id: 'wart_3' }] }));
    const cases: Array<[unknown, RegExp]> = [
      [{ status: 409, body: { code: 'REVISION_CONFLICT', serverRevision: 5 } }, /revision conflict: the server is at revision 5, the plan base was 3/],
      [{ status: 409, body: { code: 'LOCK_LOST', message: 'gone' } }, /edit lock was lost before the save landed/],
      [{ status: 400, body: { code: 'INVALID_ANNOTATION', message: 'Annotation payload is invalid' } }, /app rejected the annotation: Annotation payload is invalid/],
      [{ status: 500, body: { code: 'UNKNOWN', message: 'boom' } }, /save failed: UNKNOWN \(HTTP 500\) boom/],
    ];
    for (const [index, [response, pattern]] of cases.entries()) {
      env.app.hooks.patch = () => response as { status: number; body: unknown };
      const result = await env.call('mask_apply_plan', { plan_id: await plan() });
      assert.equal(result.isError, true);
      assert.match(textOf(result), pattern);
      assert.equal(env.app.calls('DELETE', /lock$/).length, index + 1, 'released after PATCH failure');
      assert.equal(env.app.files.get('f-saved')!.lock, null);
    }
    env.app.hooks.patch = () => ({ status: 409, body: { code: 'REVISION_CONFLICT', serverRevision: 5 } });
    env.app.hooks.release = () => ({ status: 500, body: { code: 'UNKNOWN', message: 'db down' } });
    const both = await env.call('mask_apply_plan', { plan_id: await plan() });
    assert.match(textOf(both), /revision conflict.*Also: lock release failed \(UNKNOWN\); the lock expires by itself/);

    // The failed release left this account's own lock alive: the next apply must refuse it like any other session.
    env.app.hooks.patch = undefined;
    const stale = await env.call('mask_apply_plan', { plan_id: await plan() });
    assert.match(textOf(stale), /locked by THIS account in another session/);
    env.app.files.get('f-saved')!.lock = null; // the stale lock expires
    const ok = await env.call('mask_apply_plan', { plan_id: await plan() });
    assert.equal(ok.isError, undefined, textOf(ok));
    assert.match(textOf(ok), /WARNING: lock release failed/);
  } finally {
    await env.close();
  }
});

test('plans are single use (also after a failure) and expire after 10 minutes', async () => {
  let clock = Date.parse('2026-12-17T08:00:00Z');
  const env = await setup({ plans: new PlanStore({ now: () => clock }) });
  try {
    let next = 2;
    const plan = async () => planIdOf(await env.call('mask_plan_edits', { file_id: 'f-saved', edits: [{ op: 'relabel', id: 'wart_3', label: `w${next++}` }] }));
    const once = await plan();
    assert.equal((await env.call('mask_apply_plan', { plan_id: once })).isError, undefined);
    const before = env.app.requests.length;
    const twice = await env.call('mask_apply_plan', { plan_id: once });
    assert.match(textOf(twice), /already applied or attempted; a plan applies at most once/);
    assert.equal(env.app.requests.length, before, 'no request for a used plan');

    env.app.hooks.patch = () => ({ status: 409, body: { code: 'LOCK_LOST' } });
    const failed = await plan();
    await env.call('mask_apply_plan', { plan_id: failed });
    env.app.hooks.patch = undefined;
    assert.match(textOf(await env.call('mask_apply_plan', { plan_id: failed })), /already applied or attempted/);

    const late = await plan();
    clock += 10 * 60 * 1000 + 1;
    const count = env.app.requests.length;
    assert.match(textOf(await env.call('mask_apply_plan', { plan_id: late })), /expired \(plans are valid for 10 minutes\)/);
    assert.equal(env.app.requests.length, count);
    assert.match(textOf(await env.call('mask_apply_plan', { plan_id: 'no-such-plan' })), /unknown/);
  } finally {
    await env.close();
  }
});

test('remote-write guard: refused before any HTTP request unless MASK_EDITOR_ALLOW_REMOTE_WRITES=1', async () => {
  const remote = 'https://annotation.example.test';
  assert.equal(remoteWriteBlockReason({ baseUrl: 'http://localhost:3000', allowRemoteWrites: false }), null);
  assert.equal(remoteWriteBlockReason({ baseUrl: 'http://127.0.0.1:3217', allowRemoteWrites: false }), null);
  assert.equal(remoteWriteBlockReason({ baseUrl: 'http://[::1]:3000', allowRemoteWrites: false }), null);
  assert.match(remoteWriteBlockReason({ baseUrl: remote, allowRemoteWrites: false })!, /annotation\.example\.test are blocked/);
  assert.equal(remoteWriteBlockReason({ baseUrl: remote, allowRemoteWrites: true }), null);

  const realFetch = globalThis.fetch;
  const fetched: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    fetched.push(String(input));
    throw new Error('network disabled in this test');
  }) as typeof fetch;
  try {
    for (const allowRemoteWrites of [false, true]) {
      const plans = new PlanStore();
      const plan = plans.add({
        fileId: 'f-saved', externalKey: 'f-saved.jpg', baseUrl: remote, baseRevision: 3, baseState: 'REVIEW',
        before: savedPolygons(), after: savedPolygons().slice(1), summary: 'delete r1', ops: [],
      });
      const config: Config = { baseUrl: remote, username: AGENT.displayName, password: AGENT.password, allowRemoteWrites, stateDir: tmpdir(), problems: [] };
      const tools = createTools({ config, api: new ApiClient(config), plans, log: new WriteLog(path.join(tmpdir(), 'unused')) });
      let result: ToolResult;
      try { result = await tools.mask_apply_plan({ plan_id: plan.planId }); } catch (error) { result = errorResult(error); }
      if (!allowRemoteWrites) {
        assert.match(textOf(result), /writes to annotation\.example\.test are blocked/);
        assert.deepEqual(fetched, [], 'no HTTP request at all');
      } else {
        assert.doesNotMatch(textOf(result), /blocked/);
        assert.ok(fetched.length > 0, 'with the opt-in the guard lets the apply reach the network');
      }
      assert.ok(!textOf(result).includes(AGENT.password));
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('write log and undo: undo restores the exact polygons; refused twice and after a later edit', async () => {
  const env = await setup();
  try {
    const original = JSON.stringify(savedPolygons());
    const write = async (edits: unknown[]) => {
      const applied = await env.call('mask_apply_plan', { plan_id: planIdOf(await env.call('mask_plan_edits', { file_id: 'f-saved', edits })) });
      assert.equal(applied.isError, undefined, textOf(applied));
      return writeIdOf(applied);
    };
    const first = await write([SUBTRACT_SPLIT, { op: 'relabel', id: 'main_1_frag_1_poly_10', label: 'r7' }]);
    assert.match(textOf(await env.call('mask_write_log', {})), new RegExp(`${first} .*f-saved \\(f-saved.jpg\\) .*3→4 .*subtract_region r1`));

    const undoPlan = await env.call('mask_undo', { write_id: first });
    assert.match(textOf(undoPlan), /UNDO PLAN — nothing was written/);
    assert.match(textOf(undoPlan), /undo of write/);
    const undone = await env.call('mask_apply_plan', { plan_id: planIdOf(undoPlan) });
    assert.equal(undone.isError, undefined, textOf(undone));
    const file = env.app.files.get('f-saved')!;
    assert.equal(JSON.stringify(savedPolygonsOf(file)), original, 'exact original polygons restored');
    assert.equal(file.latestRevision, 5);
    const log = textOf(await env.call('mask_write_log', { file_id: 'f-saved' }));
    assert.match(log, new RegExp(`\\[undo of ${first}\\]`));
    assert.equal(env.log.list().find((entry) => entry.write_id === first)!.undone_by, writeIdOf(undone));
    assert.match(textOf(await env.call('mask_undo', { write_id: first })), /already undone by write/);

    const third = await write([{ op: 'delete', id: 'wart_3' }]);
    await write([{ op: 'relabel', id: 'main_1_frag_1_poly_1', label: 'r4' }]);
    const refused = await env.call('mask_undo', { write_id: third });
    assert.equal(refused.isError, true);
    assert.match(textOf(refused), /the file changed since write .*revision is 7, that write produced 6; undo refused/);
    assert.match(textOf(await env.call('mask_undo', { write_id: 'unknown' })), /not in the write log/);
  } finally {
    await env.close();
  }
});

test('planning: raster source refused, invalid edit rejected with its index, D2 warning only for REVIEW/DONE', async () => {
  const env = await setup();
  try {
    const raster = await env.call('mask_plan_edits', { file_id: 'f-raster', edits: [{ op: 'create', kind: 'wart', nodes: [[1, 1], [9, 1], [9, 9]] }] });
    assert.equal(raster.isError, true);
    assert.match(textOf(raster), /cannot plan edits: the saved mask is a raster/);
    const invalid = await env.call('mask_plan_edits', { file_id: 'f-saved', edits: [{ op: 'delete', id: 'wart_3' }, { op: 'merge', ids: ['wart_3_poly_1', 'main_1_frag_1_poly_1'] }] });
    assert.equal(invalid.isError, true);
    assert.match(textOf(invalid), /^Error: edit #1: polygon id "wart_3_poly_1" not found/);
    assert.match(textOf(invalid), /Next: fix that edit and call mask_plan_edits again; nothing was planned/);
    const none = await env.call('mask_plan_edits', { file_id: 'f-empty', edits: [{ op: 'create', kind: 'wart', nodes: [[1, 1], [9, 1], [9, 9]] }] });
    assert.doesNotMatch(textOf(none), /→ DRAFT: saving sends/);
    assert.match(textOf(none), /no polygons yet/);
    assert.equal(schemas.mask_plan_edits.safeParse({ file_id: 'f', edits: [{ op: 'delete', id: 'abcdef', extra: 1 }] }).success, false);
  } finally {
    await env.close();
  }
});

test('session expiry: a 401 triggers exactly one re-login and the call succeeds', async () => {
  const env = await setup();
  try {
    await env.call('mask_list_projects', {});
    env.app.expireSessions();
    const info = await env.call('mask_file_info', { file_id: 'f-saved' });
    assert.equal(info.isError, undefined, textOf(info));
    assert.equal(env.app.calls('POST', /auth\/login$/).length, 2);
    assert.equal(env.app.calls('GET', /\/editor$/).length, 2, 'the 401 request was retried once');
  } finally {
    await env.close();
  }
});

test('bad credentials: clear error, password never echoed', async () => {
  const env = await setup({ config: { password: 'Wrong-Password-Value-77' } });
  try {
    const result = await env.call('mask_list_projects', {});
    assert.equal(result.isError, true);
    assert.match(textOf(result), /login failed: invalid MASK_EDITOR_USERNAME \/ MASK_EDITOR_PASSWORD/);
    assert.ok(!textOf(result).includes('Wrong-Password-Value-77'));
    const unconfigured = await setup({ config: { problems: ['MASK_EDITOR_USERNAME and MASK_EDITOR_PASSWORD must be set.'] } });
    try {
      const missing = await unconfigured.call('mask_list_projects', {});
      assert.match(textOf(missing), /MCP configuration problem/);
      assert.equal(unconfigured.app.requests.length, 0);
    } finally {
      await unconfigured.close();
    }
  } finally {
    await env.close();
  }
});

test('config: env file only supplies MASK_EDITOR_* keys and never overrides the real environment', async () => {
  assert.deepEqual(parseEnvFile('# c\nMASK_EDITOR_USERNAME="agent"\nDATABASE_URL=postgres://x\nexport MASK_EDITOR_URL=http://localhost:3217 # dev\n'), {
    MASK_EDITOR_USERNAME: 'agent', MASK_EDITOR_URL: 'http://localhost:3217',
  });
  const dir = await mkdtemp(path.join(tmpdir(), 'mask-editor-config-'));
  try {
    const { writeFile } = await import('node:fs/promises');
    const envFile = path.join(dir, 'test.env');
    await writeFile(envFile, 'MASK_EDITOR_USERNAME=file-user\nMASK_EDITOR_PASSWORD=file-pass\nMASK_EDITOR_URL=http://127.0.0.1:4000/\n');
    const config = loadConfig({ MASK_EDITOR_ENV_FILE: envFile, MASK_EDITOR_USERNAME: 'env-user' }, dir);
    assert.deepEqual([config.username, config.password, config.baseUrl, config.problems], ['env-user', 'file-pass', 'http://127.0.0.1:4000', []]);
    assert.equal(config.stateDir, path.join(dir, '.state'));
    assert.match(loadConfig({ MASK_EDITOR_URL: 'http://u:p@localhost:3000', MASK_EDITOR_USERNAME: 'a', MASK_EDITOR_PASSWORD: 'b' }, dir).problems[0], /must not contain credentials/);
    assert.match(loadConfig({}, dir).problems.join(' '), /MASK_EDITOR_USERNAME and MASK_EDITOR_PASSWORD must be set/);
    assert.equal(loadConfig({ MASK_EDITOR_USERNAME: 'a', MASK_EDITOR_PASSWORD: 'b' }, dir).baseUrl, 'http://localhost:3000');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
