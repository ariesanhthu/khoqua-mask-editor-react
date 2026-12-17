// End-to-end run of the Mask Editor MCP against the ISOLATED app copy (Worker B harness).
//
//   node mcp/mask-editor/e2e/run-e2e.mjs            start fresh isolated server, seed, run checks, stop server
//   node mcp/mask-editor/e2e/run-e2e.mjs --reuse    use the running isolated server + e2e/out/fixture.json
//                                                   (fixture must be fresh: checks assume the seeded state)
//   options: --keep-server (do not stop it at the end), --no-browser (skip the editor screenshot)
//
// The MCP is spawned exactly as REPO/.mcp.json "mask-editor" says (cwd REPO), over stdio, with
// MASK_EDITOR_URL=http://localhost:3263 and the seeded admin. Every check prints PASS/FAIL; exit code 1 on any FAIL.
// Only http://localhost:3263 (and, for check 11, this machine's LAN address of the same server) is contacted.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  BASE, OUT_DIR, PKG_DIR, PORT, REPO, SERVER_LOG, Session, assertIsolated, currentPolygons, ensureOut,
  loadSharp, polygonArea, polygonBbox, readFixture, sleep,
} from './lib.mjs';
import { startIsolated } from './start-isolated.mjs';
import { seedFixture } from './seed-fixture.mjs';
import { stopIsolated } from './stop-isolated.mjs';

const args = new Set(process.argv.slice(2));
const TOOL_TIMEOUT = { timeout: 240_000 };
const EXPECTED_TOOLS = [
  'mask_list_projects', 'mask_list_files', 'mask_file_info', 'mask_view', 'mask_get_polygons', 'mask_find_suspects',
  'mask_plan_edits', 'mask_undo', 'mask_write_log', 'mask_apply_plan',
];
const READ_TOOLS = ['mask_list_projects', 'mask_list_files', 'mask_file_info', 'mask_view', 'mask_get_polygons', 'mask_find_suspects', 'mask_write_log'];

// ─── reporting ──────────────────────────────────────────────────────────
const results = [];
function record(check, pass, detail) {
  results.push({ check, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${check} — ${detail}`);
}
function info(message) { console.log(`      ${message}`); }
/** Runs one numbered check; an exception is a FAIL with its message, never an abort of the whole run. */
async function check(name, fn) {
  try {
    await fn();
  } catch (error) {
    record(name, false, `exception: ${error?.stack?.split('\n').slice(0, 3).join(' | ') ?? error}`);
  }
}

// ─── MCP plumbing ───────────────────────────────────────────────────────
const transcript = []; // every tool result, for the secrets scan (check 12)
const stderrChunks = [];

async function waitForWorkerA(limitMs = 40 * 60_000) {
  const serverFile = path.join(PKG_DIR, 'src', 'server.ts');
  const sdk = path.join(PKG_DIR, 'node_modules', '@modelcontextprotocol', 'sdk', 'package.json');
  const started = Date.now();
  while (!(existsSync(serverFile) && existsSync(sdk))) {
    if (Date.now() - started > limitMs) throw new Error('Worker A server.ts / node_modules not present after 40 minutes');
    console.log('      waiting for mcp/mask-editor/src/server.ts and node_modules ...');
    await sleep(30_000);
  }
}

async function loadSdk() {
  const base = path.join(PKG_DIR, 'node_modules', '@modelcontextprotocol', 'sdk', 'dist', 'esm');
  const { Client } = await import(pathToFileURL(path.join(base, 'client', 'index.js')).href);
  const { StdioClientTransport } = await import(pathToFileURL(path.join(base, 'client', 'stdio.js')).href);
  return { Client, StdioClientTransport };
}

/** The "mask-editor" entry of REPO/.mcp.json, with ${VAR:-default} expanded like Claude Code does. */
function mcpLaunchConfig() {
  const config = JSON.parse(readFileSync(path.join(REPO, '.mcp.json'), 'utf8'));
  const entry = config.mcpServers?.['mask-editor'];
  if (!entry) return null;
  const expand = (value) => String(value).replace(/\$\{([A-Z0-9_]+)(?::-([^}]*))?\}/g, (_, name, fallback) => process.env[name] ?? fallback ?? '');
  return { command: entry.command, args: (entry.args ?? []).map(expand), env: Object.fromEntries(Object.entries(entry.env ?? {}).map(([k, v]) => [k, expand(v)])) };
}

async function connectMcp(sdk, { url, stateDir, label }) {
  const launch = mcpLaunchConfig() ?? {
    command: 'node',
    args: ['--experimental-strip-types', '--no-warnings', '--loader', './annotation-tool/scripts/resolve-typescript.mjs', './mcp/mask-editor/src/server.ts'],
    env: {},
  };
  const emptyEnvFile = path.join(OUT_DIR, 'empty.env');
  writeFileSync(emptyEnvFile, '# intentionally empty: the e2e run passes everything through the environment\n');
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('MASK_EDITOR_')));
  Object.assign(env, launch.env, {
    MASK_EDITOR_URL: url,
    MASK_EDITOR_USERNAME: fixture.admin.username,
    MASK_EDITOR_PASSWORD: fixture.admin.password,
    MASK_EDITOR_STATE_DIR: stateDir,
    MASK_EDITOR_ENV_FILE: emptyEnvFile, // never pick up a developer's mcp/mask-editor/.env (could allow remote writes)
  });
  const transport = new sdk.StdioClientTransport({ command: launch.command, args: launch.args, cwd: REPO, env, stderr: 'pipe' });
  transport.stderr?.on('data', (chunk) => stderrChunks.push({ label, text: chunk.toString() }));
  const client = new sdk.Client({ name: 'mask-editor-e2e', version: '1.0.0' });
  await client.connect(transport);
  return { client, transport, launch };
}

function textOf(result) {
  return (result?.content ?? []).filter((part) => part.type === 'text').map((part) => part.text).join('\n');
}

/** Calls a tool; returns { isError, text, structured, images, raw }. Every result goes to the transcript. */
async function call(client, name, toolArgs, label = 'main') {
  const raw = await client.callTool({ name, arguments: toolArgs }, undefined, TOOL_TIMEOUT);
  transcript.push({ label, name, args: toolArgs, result: raw });
  const text = textOf(raw);
  return {
    isError: raw.isError === true,
    text,
    structured: raw.structuredContent,
    images: (raw.content ?? []).filter((part) => part.type === 'image'),
    raw,
    all: `${text}\n${raw.structuredContent ? JSON.stringify(raw.structuredContent) : ''}`,
  };
}

const oneLine = (text, max = 220) => text.replace(/\s+/g, ' ').trim().slice(0, max);
const planIdOf = (result) => result.structured?.plan_id ?? /plan[_ ]id\W{0,4}([A-Za-z0-9_-]{6,})/i.exec(result.all)?.[1] ?? null;
const writeIdOf = (result) => result.structured?.write_id ?? /write[_ ]id\W{0,4}([A-Za-z0-9_-]{6,})/i.exec(result.all)?.[1] ?? null;

// ─── app-side helpers (harness sessions, not the MCP) ──────────────────
let fixture;
let admin;     // seeded admin, own cookie (the "MCP account in a browser tab" for check 7)
let admin2;    // the second ADMIN ("another person")
const harnessSecrets = new Set();

async function snapshot(fileId) {
  const response = await admin2.editor(fileId);
  if (!response.ok) throw new Error(`/editor ${fileId} → ${response.status}`);
  const bootstrap = response.data;
  return {
    bootstrap,
    revision: bootstrap.annotation?.revision ?? 0,
    status: bootstrap.annotation?.status ?? 'UNSTARTED',
    lockedBy: bootstrap.lockedBy ?? null,
    polygons: currentPolygons(bootstrap),
    operations: bootstrap.annotation?.segmentation?.maskOperations ?? null,
  };
}

async function lockAs(session, fileId) {
  const lock = await session.lock(fileId);
  if (!lock.ok) throw new Error(`${session.name} could not lock ${fileId}: ${lock.status} ${JSON.stringify(lock.data)}`);
  harnessSecrets.add(lock.data.lockToken);
  return lock.data;
}

/** A human edit through the real API: lock, PATCH with the given polygons, release. */
async function humanSave(session, fileId, polygons) {
  const current = await snapshot(fileId);
  const lock = await lockAs(session, fileId);
  try {
    const segmentation = current.bootstrap.annotation?.segmentation ?? {};
    const saved = await session.saveDraft(fileId, lock.lockToken, {
      baseRevision: lock.baseRevision,
      segmentation: {
        humanAction: 'MODIFIED',
        ...(segmentation.wartPoints ? { wartPoints: segmentation.wartPoints } : {}),
        maskOperations: [{ type: 'POLYGON_SET', polygons }],
      },
      breakpoints: current.bootstrap.annotation?.breakpoints ?? { state: 'NOT_ANNOTATED', points: [] },
    });
    if (!saved.ok) throw new Error(`human save failed: ${saved.status} ${JSON.stringify(saved.data)}`);
    return saved.data;
  } finally {
    await session.unlock(fileId, lock.lockToken);
  }
}

// Server-log window: the dev server prints one line per request; used to prove "no lock/PATCH was sent".
const logMark = () => (existsSync(SERVER_LOG) ? statSync(SERVER_LOG).size : 0);
async function logSince(mark) {
  await sleep(400);
  const buffer = readFileSync(SERVER_LOG);
  return buffer.subarray(mark).toString('utf8');
}
const countRequests = (text, method, route) => text.split(/\r?\n/)
  .filter((line) => line.includes(` ${method} ${route}`) && !line.includes(`${route}/`)).length;

const deepEqual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const byId = (polygons) => new Map(polygons.map((polygon) => [polygon.id, polygon]));
const near = (a, b, tolerance = 0.5) => Math.abs(a - b) <= tolerance;
const bboxEq = (a, b) => a.every((value, index) => near(value, b[index]));

// ─── main ───────────────────────────────────────────────────────────────
async function main() {
  ensureOut();
  let started = false;
  if (!args.has('--reuse')) {
    await startIsolated();
    started = true;
  }
  const mcps = [];
  try {
    await assertIsolated(BASE);
    fixture = args.has('--reuse') ? readFixture() : await seedFixture();
    admin = new Session(BASE, 'admin-browser-tab');
    await admin.login(fixture.admin.username, fixture.admin.password);
    admin2 = new Session(BASE, 'admin2');
    await admin2.login(fixture.admin2.username, fixture.admin2.password);
    harnessSecrets.add(admin.cookieValue).add(admin2.cookieValue).add(fixture.admin2.password);

    await waitForWorkerA();
    const sdk = await loadSdk();
    const stateDir = path.join(OUT_DIR, 'state');
    rmSync(stateDir, { recursive: true, force: true });
    mkdirSync(stateDir, { recursive: true });
    const primary = await connectMcp(sdk, { url: BASE, stateDir, label: 'main' });
    mcps.push(primary);
    info(`MCP spawned from ${mcpLaunchConfig() ? '.mcp.json "mask-editor"' : 'spec defaults (.mcp.json has no mask-editor entry!)'}: ${primary.launch.command} ${primary.launch.args.join(' ')}`);
    await runChecks(sdk, primary.client, stateDir, mcps);
    if (!args.has('--no-browser')) await check('optional: editor screenshot', () => editorScreenshot());
  } finally {
    for (const { client } of mcps) await client.close().catch(() => {});
    if (started && !args.has('--keep-server')) await stopIsolated();
  }
  const failed = results.filter((result) => !result.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed${failed.length ? `; FAILED: ${failed.map((r) => r.check).join(', ')}` : ''}`);
  writeFileSync(path.join(OUT_DIR, 'results.json'), JSON.stringify(results, null, 2));
  // Every tool call and its text result (image bytes dropped) for a human look; secrets were checked in check 12.
  writeFileSync(path.join(OUT_DIR, 'transcript.json'), JSON.stringify(transcript.map(({ label, name, args: toolArgs, result }) => ({
    label, name, args: toolArgs, isError: result.isError === true,
    content: (result.content ?? []).map((part) => (part.type === 'image' ? { type: 'image', mimeType: part.mimeType, bytes: Math.round(part.data.length * 0.75) } : part)),
  })), null, 2));
  process.exitCode = failed.length ? 1 : 0;
}

async function runChecks(sdk, mcp, stateDir, mcps) {
  const A = fixture.files.A;
  const B = fixture.files.B;
  const [r1, r2, w1, w2, r3, r6] = A.polygons; // fixed order, see seed-fixture.mjs
  let write1 = null;
  let planAfter = null;

  // 0 ─ registration
  await check('0 .mcp.json entry', async () => {
    const launch = mcpLaunchConfig();
    const files = (launch?.args ?? []).filter((arg) => /\.(m?[jt]s)$/.test(arg)).map((arg) => path.resolve(REPO, arg));
    const missing = files.filter((file) => !existsSync(file));
    const cloudflare = JSON.parse(readFileSync(path.join(REPO, '.mcp.json'), 'utf8')).mcpServers ?? {};
    record('0 .mcp.json entry', Boolean(launch) && missing.length === 0 && Boolean(cloudflare['cloudflare-api'] && cloudflare['cloudflare-docs']),
      launch ? `mask-editor: ${launch.command} ${launch.args.join(' ')}; files exist: ${missing.length ? `NO (${missing.join(', ')})` : 'yes'}; cloudflare entries kept: ${Boolean(cloudflare['cloudflare-api'] && cloudflare['cloudflare-docs'])}`
        : 'REPO/.mcp.json has no "mask-editor" entry (spec §6); the run used the spec\'s command line instead');
  });

  // 1 ─ tools
  await check('1 listTools', async () => {
    const { tools } = await mcp.listTools();
    const names = tools.map((tool) => tool.name).sort();
    const sameSet = deepEqual(names, [...EXPECTED_TOOLS].sort());
    const readOnlyMissing = READ_TOOLS.filter((name) => tools.find((tool) => tool.name === name)?.annotations?.readOnlyHint !== true);
    const apply = tools.find((tool) => tool.name === 'mask_apply_plan');
    const applyOk = apply?.annotations?.destructiveHint === true && apply?.annotations?.idempotentHint === false && apply?.annotations?.readOnlyHint !== true;
    const planHints = ['mask_plan_edits', 'mask_undo'].map((name) => `${name}.readOnlyHint=${tools.find((tool) => tool.name === name)?.annotations?.readOnlyHint}`);
    const openSchemas = tools.filter((tool) => tool.inputSchema?.additionalProperties !== false).map((tool) => tool.name);
    record('1 listTools', sameSet && tools.length === 10 && !readOnlyMissing.length && applyOk,
      `${tools.length} tools [${names.join(', ')}]; readOnlyHint missing on: ${readOnlyMissing.join(', ') || 'none'}; `
      + `apply hints ${JSON.stringify(apply?.annotations ?? {})}; ${planHints.join(', ')}; additionalProperties not false: ${openSchemas.join(', ') || 'none'}`);
  });

  // 2 ─ list_projects / list_files / file_info
  await check('2 list/info', async () => {
    const projects = await call(mcp, 'mask_list_projects', {});
    const files = await call(mcp, 'mask_list_files', { project_id: fixture.projectId, search: 'E2E_MCP' });
    const infoA = await call(mcp, 'mask_file_info', { file_id: A.id });
    const problems = [];
    if (projects.isError || !projects.all.includes(fixture.projectId)) problems.push('project id missing from list_projects');
    if (files.isError || !files.all.includes(A.id) || !files.all.includes(B.id)) problems.push('fixture files missing from list_files');
    if (!/UNSTARTED/.test(files.all) || !/DRAFT/.test(files.all)) problems.push('list_files states (A UNSTARTED, B DRAFT) not shown');
    if (infoA.isError) problems.push(`file_info error: ${oneLine(infoA.text)}`);
    if (!/prelabel/i.test(infoA.all)) problems.push('source prelabel not shown');
    if (!/UNSTARTED/.test(infoA.all)) problems.push('state UNSTARTED not shown');
    if (!/800/.test(infoA.all) || !/600/.test(infoA.all)) problems.push('size 800×600 not shown');
    // One table row per polygon: id, label, area (px², rounded 0.1), bbox; the hole count 1 on w1's row.
    const expected = new Map([[r1.id, ['40000', '[100, 100, 300, 300]']], [r2.id, ['40000', '[300, 100, 500, 300]']],
      [w1.id, ['30000', '[550, 320, 750, 520]']], [w2.id, ['4.5', '[60, 520, 63, 523]']], [r3.id, [null, '[150, 380, 250, 480]']],
      [r6.id, [null, '[600, 60, 700, 160]']]]);
    const rows = infoA.text.split(/\r?\n/);
    for (const polygon of A.polygons) {
      const row = rows.find((line) => line.includes(polygon.id));
      if (!row) { problems.push(`no table row with the full id of ${polygon.label}`); continue; }
      const [area, bbox] = expected.get(polygon.id);
      if (!new RegExp(`\\b${polygon.label}\\b`).test(row)) problems.push(`${polygon.label}: label not on its row`);
      if (area && !new RegExp(`(^|[^\\d.])${area.replace('.', '\\.')}([^\\d.]|$)`).test(row)) problems.push(`${polygon.label}: area ${area} not on its row`);
      if (!row.includes(bbox)) problems.push(`${polygon.label}: bbox ${bbox} not on its row`);
      if (!/\bmodel\b/.test(row)) problems.push(`${polygon.label}: meta.source (model) not on its row`);
    }
    const w1Row = rows.find((line) => line.includes(w1.id)) ?? '';
    if (!/\|\s*1\s*\|/.test(w1Row)) problems.push('w1 row does not show its hole count 1');
    info(`r3 (bow-tie) row: ${oneLine(rows.find((line) => line.includes(r3.id)) ?? '', 160)}`);
    info(`file_info A: ${oneLine(infoA.text, 400)}`);
    record('2 list/info', problems.length === 0, problems.length ? problems.join('; ') : `list_projects/list_files/file_info agree with fixture (6 polygons: id, label, area, bbox, holes, meta.source; prelabel, UNSTARTED)`);
  });

  // 3 ─ suspects
  await check('3 find_suspects', async () => {
    const result = await call(mcp, 'mask_find_suspects', { file_id: A.id });
    const lines = result.text.split(/\r?\n/);
    const has = (checkName, polygon) => lines.some((line) => line.includes(checkName) && (line.includes(polygon.id.slice(0, 6)) || new RegExp(`\\b${polygon.label}\\b`).test(line)));
    const tiny = has('tiny', w2);
    const r3Flag = has('self_intersection', r3) ? 'self_intersection' : has('invalid_ring', r3) ? 'invalid_ring' : null;
    const selfX = has('self_intersection', r6);
    const falseOverlap = lines.some((line) => /overlap|duplicate/.test(line) && line.includes(r1.id.slice(0, 6)) && line.includes(r2.id.slice(0, 6)));
    info(`suspects: ${oneLine(result.text, 500)}`);
    record('3 find_suspects', !result.isError && tiny && selfX && Boolean(r3Flag),
      `tiny w2: ${tiny}; self_intersection r6 (asymmetric bow-tie): ${selfX}; r3 (symmetric bow-tie, signed area 0) reported as: ${r3Flag}; touching r1/r2 flagged as overlap/duplicate: ${falseOverlap}`);
  });

  // 4 ─ view
  await check('4 mask_view', async () => {
    const sharp = loadSharp();
    const checks = [];
    for (const [name, toolArgs, maxSide] of [
      ['view.jpg', { file_id: A.id }, 1024],
      ['view-256.jpg', { file_id: A.id, max_side: 256 }, 256],
      ['view-crop-r1.jpg', { file_id: A.id, crop_polygon_id: r1.id.slice(0, 8), style: 'outline' }, 1024],
    ]) {
      const result = await call(mcp, 'mask_view', toolArgs);
      const image = result.images[0];
      if (result.isError || !image) { checks.push(`${name}: ${result.isError ? oneLine(result.text) : 'no image content'}`); continue; }
      const bytes = Buffer.from(image.data, 'base64');
      const meta = await sharp(bytes).metadata();
      writeFileSync(path.join(OUT_DIR, name), bytes);
      const ok = image.mimeType === 'image/jpeg' && meta.format === 'jpeg' && Math.max(meta.width, meta.height) <= maxSide;
      checks.push(`${name} ${meta.format} ${meta.width}×${meta.height} (max ${maxSide}) ${ok ? 'ok' : 'BAD'}; text: ${oneLine(result.text, 120)}`);
    }
    record('4 mask_view', checks.every((line) => line.includes(' ok;')), checks.join(' | '));
  });

  // 2b ─ exact coordinates (extra)
  await check('2b get_polygons', async () => {
    const problems = [];
    const result = await call(mcp, 'mask_get_polygons', { file_id: A.id, polygon_ids: [w1.id.slice(0, 8), r1.id] });
    if (result.isError) problems.push(oneLine(result.text));
    const compact = result.all.replace(/\s+/g, '');
    const pairs = (nodes) => JSON.stringify(nodes.map((node) => [node.x, node.y]));
    for (const [name, nodes] of [['w1 outer', w1.nodes], ['w1 hole', w1.holes[0]], ['r1', r1.nodes]]) {
      if (!compact.includes(pairs(nodes))) problems.push(`${name} ring ${pairs(nodes)} not returned exactly`);
    }
    const capped = await call(mcp, 'mask_get_polygons', { file_id: A.id, polygon_ids: [w1.id], max_vertices: 4 });
    if (capped.isError || !/"too_many_vertices":8/.test(capped.all.replace(/\s+/g, ''))) problems.push(`max_vertices 4 on 8-vertex w1: ${oneLine(capped.text, 150)}`);
    const short = await call(mcp, 'mask_get_polygons', { file_id: A.id, polygon_ids: [r1.id.slice(0, 3)] });
    if (!short.isError) problems.push('a 3-character id prefix was accepted');
    record('2b get_polygons', problems.length === 0, problems.length ? problems.join('; ')
      : 'exact rings for w1 (outer + hole) and r1 via 8-char prefix / full id; too_many_vertices: 8 with max_vertices 4; 3-char prefix refused');
  });

  // 5 ─ plan (no write)
  const edits = [
    { op: 'create', nodes: [[350, 400], [450, 400], [450, 480], [350, 480]], kind: 'ridge' },
    { op: 'subtract_region', id: r1.id, nodes: [[160, 80], [200, 80], [200, 320], [160, 320]] },
    { op: 'delete', id: w2.id.slice(0, 8) }, // unique prefix ≥ 6 characters
    { op: 'relabel', id: r2.id, label: 'r9' },
  ];
  let plan1 = null;
  await check('5 plan_edits', async () => {
    const before = await snapshot(A.id);
    const result = await call(mcp, 'mask_plan_edits', { file_id: A.id, edits });
    plan1 = planIdOf(result);
    const after = await snapshot(A.id);
    planAfter = result;
    const problems = [];
    if (result.isError) problems.push(`refused: ${oneLine(result.text)}`);
    if (!plan1) problems.push('no plan_id');
    for (const word of ['create', 'delete', 'relabel']) if (!new RegExp(word, 'i').test(result.all)) problems.push(`no ${word} row`);
    if (!/split|subtract|modify/i.test(result.all)) problems.push('no split/modify row');
    if (!/r9/.test(result.all)) problems.push('relabel target r9 not shown');
    if (!/\b12000\b/.test(result.all) || !/\b20000\b/.test(result.all)) problems.push('split piece areas 20000/12000 not shown');
    if (after.revision !== before.revision || after.bootstrap.annotation !== null || after.lockedBy) problems.push('something was written or locked');
    info(`plan: ${oneLine(result.text, 600)}`);
    record('5 plan_edits', problems.length === 0, problems.length ? problems.join('; ') : `plan ${plan1}; table has create/split/delete/relabel; /editor unchanged (no annotation, revision 0, no lock)`);
  });

  // 5b ─ invalid plans are rejected whole; preview image (extra)
  await check('5b invalid plans / preview', async () => {
    const problems = [];
    const cases = [
      ['self-intersecting create', [{ op: 'relabel', id: r2.id, label: 'r8' }, { op: 'create', nodes: [[350, 400], [450, 480], [450, 420], [350, 480]], kind: 'ridge' }], /intersect/i],
      ['subtract everything', [{ op: 'subtract_region', id: r2.id, nodes: [[290, 90], [510, 90], [510, 310], [290, 310]] }], /delete/i],
      ['add_region not touching', [{ op: 'add_region', id: r2.id, nodes: [[350, 400], [450, 400], [450, 480], [350, 480]] }], /touch|create/i],
      ['bad label', [{ op: 'relabel', id: r2.id, label: 'x1' }], /label/i],
      ['unknown id', [{ op: 'delete', id: 'ffffffff-0000' }], /not found/i],
    ];
    for (const [name, edits, reason] of cases) {
      const result = await call(mcp, 'mask_plan_edits', { file_id: A.id, edits });
      if (!result.isError || planIdOf(result)) problems.push(`${name}: not rejected (${oneLine(result.text, 120)})`);
      else if (!reason.test(result.text)) problems.push(`${name}: rejected for another reason (${oneLine(result.text, 120)})`);
      else info(`${name}: ${oneLine(result.text, 140)}`);
    }
    const preview = await call(mcp, 'mask_plan_edits', { file_id: A.id, edits: [{ op: 'relabel', id: r2.id, label: 'r8' }], preview_image: true });
    const image = preview.images[0];
    if (preview.isError || !image || image.mimeType !== 'image/jpeg') problems.push(`preview_image: ${oneLine(preview.text, 120)}`);
    else writeFileSync(path.join(OUT_DIR, 'plan-preview.jpg'), Buffer.from(image.data, 'base64'));
    const unchanged = await snapshot(A.id);
    if (unchanged.bootstrap.annotation !== null || unchanged.lockedBy) problems.push('a rejected/preview plan wrote or locked something');
    record('5b invalid plans / preview', problems.length === 0, problems.length ? problems.join('; ')
      : `${cases.length} invalid plans rejected without plan_id (first edit valid in case 1 → whole plan rejected); preview JPEG saved; nothing written`);
  });

  // 6 ─ apply
  let afterApply = null;
  await check('6 apply_plan', async () => {
    if (!plan1) throw new Error('no plan from check 5');
    const before = await snapshot(A.id);
    const result = await call(mcp, 'mask_apply_plan', { plan_id: plan1 });
    write1 = writeIdOf(result);
    const after = await snapshot(A.id);
    afterApply = after;
    const problems = [];
    if (result.isError) problems.push(`refused: ${oneLine(result.text)}`);
    if (!write1) problems.push('no write_id');
    if (!(after.revision > before.revision)) problems.push(`revision ${before.revision} → ${after.revision}`);
    if (after.status !== 'DRAFT') problems.push(`state ${after.status}`);
    if (after.lockedBy) problems.push(`lock not released (lockedBy ${after.lockedBy})`);
    if (after.operations?.length !== 1 || after.operations[0].type !== 'POLYGON_SET') problems.push(`maskOperations ${JSON.stringify(after.operations?.map((op) => op.type))}`);
    const polygons = byId(after.polygons);
    const fixtureById = byId(A.polygons);
    // Untouched polygons byte-identical, same relative order.
    for (const untouched of [w1, r3, r6]) if (!deepEqual(polygons.get(untouched.id), fixtureById.get(untouched.id))) problems.push(`${untouched.label} not byte-identical`);
    const order = after.polygons.map((polygon) => polygon.id).filter((id) => [w1.id, r3.id, r6.id].includes(id));
    if (!deepEqual(order, [w1.id, r3.id, r6.id])) problems.push('untouched order changed');
    if (polygons.has(w2.id)) problems.push('w2 not deleted');
    const r2After = polygons.get(r2.id);
    if (!r2After || r2After.label !== 'r9' || !deepEqual(r2After.nodes, r2.nodes) || r2After.meta?.semantic !== 'main_flesh_band') problems.push(`r2 relabel wrong: ${JSON.stringify(r2After?.label)}`);
    const r1After = polygons.get(r1.id);
    if (!r1After || r1After.label !== 'r1' || !near(polygonArea(r1After), 20000) || !bboxEq(polygonBbox(r1After), [200, 100, 300, 300])) {
      problems.push(`r1 should keep id/label as the larger piece 200..300 (got ${r1After ? `${r1After.label} area ${polygonArea(r1After)} bbox ${polygonBbox(r1After)}` : 'missing'})`);
    }
    const fresh = after.polygons.filter((polygon) => !fixtureById.has(polygon.id));
    const piece = fresh.find((polygon) => bboxEq(polygonBbox(polygon), [100, 100, 160, 300]));
    const created = fresh.find((polygon) => bboxEq(polygonBbox(polygon), [350, 400, 450, 480]));
    if (!piece || !near(polygonArea(piece), 12000) || !/^r\d+$/.test(piece.label) || ['r1', 'r2', 'r3', 'r6', 'r9'].includes(piece.label) || piece.meta?.source !== 'human') {
      problems.push(`split piece wrong: ${JSON.stringify(piece ? { label: piece.label, meta: piece.meta, area: polygonArea(piece) } : null)}`);
    }
    if (!created || !/^r\d+$/.test(created.label) || created.meta?.semantic !== 'main_flesh_band' || !near(polygonArea(created), 8000)) {
      problems.push(`created polygon wrong: ${JSON.stringify(created ? { label: created.label, meta: created.meta } : null)}`);
    }
    if (piece && created && piece.label === created.label) problems.push('duplicate label for split piece and created polygon');
    if (after.polygons.length !== 7) problems.push(`expected 7 polygons, got ${after.polygons.length}`);
    // A plan applies at most once.
    const again = await call(mcp, 'mask_apply_plan', { plan_id: plan1 });
    if (!again.isError || (await snapshot(A.id)).revision !== after.revision) problems.push(`plan applied twice: ${oneLine(again.text)}`);
    // Plan after-state (table) vs saved: every label the plan announced exists with the same area.
    const planText = planAfter?.all ?? '';
    for (const polygon of after.polygons) {
      if (!planText.includes(polygon.label) && (polygon === piece || polygon === created || polygon.id === r2.id)) problems.push(`saved label ${polygon.label} not in plan table`);
    }
    // Wart points / legacy breakpoints: file A had none.
    const segmentation = after.bootstrap.annotation?.segmentation ?? {};
    if (segmentation.wartPoints !== undefined) problems.push(`wartPoints appeared: ${JSON.stringify(segmentation.wartPoints)}`);
    if (!deepEqual(after.bootstrap.annotation?.breakpoints, { state: 'NOT_ANNOTATED', points: [] })) problems.push(`breakpoints ${JSON.stringify(after.bootstrap.annotation?.breakpoints)}`);
    info(`apply: ${oneLine(result.text, 400)}`);
    record('6 apply_plan', problems.length === 0, problems.length ? problems.join('; ')
      : `write ${write1}; revision ${before.revision} → ${after.revision}, DRAFT, one POLYGON_SET = expected after-state (r1 kept 20000 px², new ${piece.label} 12000 px², created ${created.label}, r2→r9, w2 gone, w1/r3/r6 byte-identical), no lock; re-apply of the same plan refused`);
  });

  await check('6b wart points preserved (file B)', async () => {
    const before = await snapshot(B.id);
    const [, bR2, , bW2] = B.polygons;
    const plan = await call(mcp, 'mask_plan_edits', { file_id: B.id, edits: [{ op: 'delete', id: bW2.id }, { op: 'relabel', id: bR2.id, label: 'r7' }] });
    const planId = planIdOf(plan);
    const warned = /wart/i.test(plan.all);
    const applied = planId ? await call(mcp, 'mask_apply_plan', { plan_id: planId }) : null;
    const after = await snapshot(B.id);
    const segmentation = after.bootstrap.annotation.segmentation;
    const problems = [];
    if (!planId || applied?.isError) problems.push(`plan/apply failed: ${oneLine((applied ?? plan).text)}`);
    if (!deepEqual(segmentation.wartPoints, B.wartPoints)) problems.push(`wartPoints changed: ${JSON.stringify(segmentation.wartPoints)}`);
    if (!deepEqual(after.bootstrap.annotation.breakpoints, B.breakpoints)) problems.push('legacy breakpoints changed');
    if (after.revision !== before.revision + 1) problems.push(`revision ${before.revision} → ${after.revision}`);
    const untouched = B.polygons.filter((polygon) => polygon.id !== bW2.id && polygon.id !== bR2.id);
    const afterById = byId(after.polygons);
    if (!untouched.every((polygon) => deepEqual(afterById.get(polygon.id), polygon))) problems.push('untouched polygons not byte-identical');
    record('6b wart points preserved (file B)', problems.length === 0, problems.length ? problems.join('; ')
      : `3 wart points + legacy breakpoints equal before/after; revision ${before.revision} → ${after.revision}; plan warned about wart points: ${warned}`);
  });

  // 7 ─ lock safety
  await check('7a lock held by another admin', async () => {
    const plan = await call(mcp, 'mask_plan_edits', { file_id: A.id, edits: [{ op: 'relabel', id: w1.id, label: 'w8' }] });
    const planId = planIdOf(plan);
    const before = await snapshot(A.id);
    const lock = await lockAs(admin2, A.id);
    const mark = logMark();
    const planLocked = await call(mcp, 'mask_plan_edits', { file_id: A.id, edits: [{ op: 'relabel', id: w1.id, label: 'w8' }] });
    const apply = planId ? await call(mcp, 'mask_apply_plan', { plan_id: planId }) : null;
    const log = await logSince(mark);
    const heartbeat = await admin2.heartbeat(A.id, lock.lockToken);
    const after = await snapshot(A.id);
    await admin2.unlock(A.id, lock.lockToken);
    const lockPosts = countRequests(log, 'POST', `/api/files/${A.id}/lock`);
    const patches = countRequests(log, 'PATCH', `/api/files/${A.id}/annotation`);
    const problems = [];
    if (!planId) problems.push(`could not plan while free: ${oneLine(plan.text)}`);
    if (!apply?.isError) problems.push(`apply NOT refused: ${oneLine(apply?.text ?? '')}`);
    if (!/E2E Admin 2/.test(apply?.all ?? '')) problems.push('refusal does not name the lock holder');
    if (heartbeat.status !== 200) problems.push(`admin2 heartbeat ${heartbeat.status} (lock lost!)`);
    if (after.revision !== before.revision || after.lockedBy !== 'E2E Admin 2') problems.push(`after: revision ${after.revision}, lockedBy ${after.lockedBy}`);
    if (lockPosts || patches) problems.push(`MCP sent ${lockPosts} POST /lock and ${patches} PATCH while locked`);
    info(`plan while locked: ${planLocked.isError ? 'refused' : 'allowed'}; mentions the lock: ${/E2E Admin 2|locked/i.test(planLocked.all)} — ${oneLine(planLocked.text, 200)}`);
    info(`apply refusal: ${oneLine(apply?.text ?? '', 250)}`);
    record('7a lock held by another admin', problems.length === 0, problems.length ? problems.join('; ')
      : `apply refused; no POST /lock or PATCH sent; admin2 heartbeat 200; revision unchanged (${after.revision}); plan while locked was ${planLocked.isError ? 'refused' : 'allowed with the lock shown'}`);
  });

  await check('7b same account in another session', async () => {
    const plan = await call(mcp, 'mask_plan_edits', { file_id: A.id, edits: [{ op: 'relabel', id: w1.id, label: 'w8' }] });
    const planId = planIdOf(plan);
    const before = await snapshot(A.id);
    const tab = new Session(BASE, 'admin-tab');
    await tab.login(fixture.admin.username, fixture.admin.password);
    harnessSecrets.add(tab.cookieValue);
    const lock = await lockAs(tab, A.id);
    const mark = logMark();
    const apply = planId ? await call(mcp, 'mask_apply_plan', { plan_id: planId }) : null;
    const log = await logSince(mark);
    const heartbeat = await tab.heartbeat(A.id, lock.lockToken);
    const after = await snapshot(A.id);
    const released = await tab.unlock(A.id, lock.lockToken);
    const lockPosts = countRequests(log, 'POST', `/api/files/${A.id}/lock`);
    const problems = [];
    if (!planId) problems.push(`could not plan: ${oneLine(plan.text)}`);
    if (lock.takenOver) problems.push('tab lock unexpectedly took over');
    if (!apply?.isError) problems.push(`apply NOT refused: ${oneLine(apply?.text ?? '')}`);
    if (heartbeat.status !== 200) problems.push(`tab heartbeat ${heartbeat.status} — the MCP took over the user's own lock!`);
    if (after.revision !== before.revision) problems.push('revision changed');
    if (lockPosts) problems.push(`MCP sent ${lockPosts} POST /lock`);
    if (released.status !== 200) problems.push(`tab release ${released.status}`);
    info(`apply refusal: ${oneLine(apply?.text ?? '', 250)}`);
    record('7b same account in another session', problems.length === 0, problems.length ? problems.join('; ')
      : 'apply refused (lockedBySelf); no POST /lock sent; tab heartbeat 200 and release 200; revision unchanged');
  });

  // 8 ─ stale plan
  await check('8 stale plan', async () => {
    const plan = await call(mcp, 'mask_plan_edits', { file_id: A.id, edits: [{ op: 'relabel', id: w1.id, label: 'w8' }] });
    const planId = planIdOf(plan);
    const current = await snapshot(A.id);
    const changed = current.polygons.map((polygon) => (polygon.id === r2.id ? { ...polygon, label: 'r10' } : polygon));
    const saved = await humanSave(admin2, A.id, changed);
    const mark = logMark();
    const apply = planId ? await call(mcp, 'mask_apply_plan', { plan_id: planId }) : null;
    const log = await logSince(mark);
    const after = await snapshot(A.id);
    const problems = [];
    if (!planId) problems.push(`could not plan: ${oneLine(plan.text)}`);
    if (!apply?.isError) problems.push(`apply NOT refused: ${oneLine(apply?.text ?? '')}`);
    if (after.revision !== saved.revision || !deepEqual(after.polygons, changed)) problems.push('file differs from the human save');
    if (countRequests(log, 'PATCH', `/api/files/${A.id}/annotation`)) problems.push('MCP sent a PATCH');
    if (after.lockedBy) problems.push(`left locked by ${after.lockedBy}`);
    info(`apply refusal: ${oneLine(apply?.text ?? '', 250)}`);
    record('8 stale plan', problems.length === 0, problems.length ? problems.join('; ')
      : `apply refused after admin2 saved revision ${saved.revision}; file keeps admin2's polygons; no PATCH from MCP; no lock left`);
  });

  // 9 ─ write log + undo
  await check('9 write_log + undo', async () => {
    const problems = [];
    const log1 = await call(mcp, 'mask_write_log', { file_id: A.id });
    if (log1.isError || !write1 || !log1.all.includes(write1)) problems.push(`write_log does not list ${write1}`);
    const refusedUndo = await call(mcp, 'mask_undo', { write_id: write1 });
    if (!refusedUndo.isError) problems.push(`undo of ${write1} after admin2's edit NOT refused`);
    info(`undo after someone else's edit: ${refusedUndo.isError ? 'refused' : 'ALLOWED'} — ${oneLine(refusedUndo.text, 200)}`);

    const before = await snapshot(A.id);
    const created = before.polygons.find((polygon) => bboxEq(polygonBbox(polygon), [350, 400, 450, 480]));
    const plan = await call(mcp, 'mask_plan_edits', { file_id: A.id, edits: [{ op: 'delete', id: created.id }, { op: 'relabel', id: w1.id, label: 'w5' }] });
    const apply = await call(mcp, 'mask_apply_plan', { plan_id: planIdOf(plan) });
    const write2 = writeIdOf(apply);
    const mid = await snapshot(A.id);
    if (apply.isError || !write2 || mid.polygons.length !== before.polygons.length - 1) problems.push(`second write failed: ${oneLine(apply.text)}`);
    const log2 = await call(mcp, 'mask_write_log', { file_id: A.id });
    const order = [write2, write1].map((id) => log2.all.indexOf(id));
    if (order.some((index) => index < 0) || order[0] > order[1]) problems.push('write_log not newest first');
    const undo = await call(mcp, 'mask_undo', { write_id: write2 });
    const undoPlan = planIdOf(undo);
    const undoApply = undoPlan ? await call(mcp, 'mask_apply_plan', { plan_id: undoPlan }) : null;
    const restored = await snapshot(A.id);
    if (undo.isError || !undoPlan || undoApply?.isError) problems.push(`undo failed: ${oneLine((undoApply ?? undo).text)}`);
    if (!deepEqual(restored.polygons, before.polygons)) problems.push('undo did not restore the previous polygons exactly');
    if (restored.revision !== mid.revision + 1) problems.push(`undo revision ${mid.revision} → ${restored.revision}`);
    const log3 = await call(mcp, 'mask_write_log', { file_id: A.id });
    const undoneShown = /undone/i.test(log3.all);
    info(`write_log after undo: ${oneLine(log3.text, 300)}`);
    record('9 write_log + undo', problems.length === 0, problems.length ? problems.join('; ')
      : `write_log lists ${write1}; undo of it refused after admin2's edit; write ${write2} undone → polygons deep-equal to before (revision ${mid.revision} → ${restored.revision}); undone_by shown: ${undoneShown}`);
  });

  // 10 ─ D2: REVIEW → DRAFT
  await check('10 REVIEW → DRAFT', async () => {
    const current = await snapshot(A.id);
    const lock = await lockAs(admin2, A.id);
    const segmentation = current.bootstrap.annotation.segmentation;
    const done = await admin2.done(A.id, lock.lockToken, {
      baseRevision: lock.baseRevision,
      annotation: {
        segmentation: {
          humanAction: 'MODIFIED',
          wartPoints: segmentation.wartPoints ?? { state: 'NOT_ANNOTATED', points: [] },
          maskOperations: [{ type: 'POLYGON_SET', polygons: current.polygons }],
        },
        breakpoints: current.bootstrap.annotation.breakpoints,
      },
    });
    if (!done.ok) { await admin2.unlock(A.id, lock.lockToken); throw new Error(`done failed ${done.status} ${JSON.stringify(done.data)}`); }
    const review = await snapshot(A.id);
    const plan = await call(mcp, 'mask_plan_edits', { file_id: A.id, edits: [{ op: 'relabel', id: w1.id, label: 'w6' }] });
    const warned = /status REVIEW\s*(→|->)\s*DRAFT/.test(plan.all); // spec D2 wording, not the "state X → DRAFT after apply" header
    const apply = await call(mcp, 'mask_apply_plan', { plan_id: planIdOf(plan) });
    const after = await snapshot(A.id);
    const files = await admin2.get(`/api/projects/${fixture.projectId}/files?search=E2E_MCP_A`);
    const listState = files.data?.items?.find((item) => item.id === A.id)?.annotationState;
    const problems = [];
    if (review.status !== 'REVIEW') problems.push(`file not in REVIEW after done (${review.status})`);
    if (!warned) problems.push(`plan has no "REVIEW → DRAFT" warning: ${oneLine(plan.text)}`);
    if (apply.isError) problems.push(`apply refused: ${oneLine(apply.text)}`);
    if (after.status !== 'DRAFT') problems.push(`state after apply ${after.status}`);
    if (listState && listState !== 'DRAFT') problems.push(`file list state ${listState}`);
    if (after.lockedBy) problems.push(`left locked by ${after.lockedBy}`);
    record('10 REVIEW → DRAFT', problems.length === 0, problems.length ? problems.join('; ')
      : `done → REVIEW; plan warned "REVIEW → DRAFT"; apply → DRAFT (revision ${review.revision} → ${after.revision}, list ${listState ?? 'n/a'})`);
  });

  // 11 ─ remote-write guard
  await check('11 remote guard', async () => {
    const lanIp = (/Network:\s+http:\/\/([0-9.]+):/.exec(readFileSync(SERVER_LOG, 'utf8')) ?? [])[1]
      ?? Object.values(os.networkInterfaces()).flat().find((entry) => entry.family === 'IPv4' && !entry.internal)?.address;
    if (!lanIp) throw new Error('no LAN IPv4 address found');
    const remoteUrl = `http://${lanIp}:${PORT}`;
    const reachable = await fetch(`${remoteUrl}/api/health`).then((response) => response.status).catch((error) => `unreachable (${error.cause?.code ?? error.message})`);
    const remoteState = path.join(OUT_DIR, 'state-remote');
    rmSync(remoteState, { recursive: true, force: true });
    const remote = await connectMcp(sdk, { url: remoteUrl, stateDir: remoteState, label: 'remote' });
    mcps.push(remote);
    const w1Now = (await snapshot(A.id)).polygons.find((polygon) => polygon.id === w1.id);
    const before = await snapshot(A.id);
    const plan = await call(remote.client, 'mask_plan_edits', { file_id: A.id, edits: [{ op: 'relabel', id: w1Now.id, label: 'w7' }] }, 'remote');
    const planId = planIdOf(plan);
    const mark = logMark();
    const apply = await call(remote.client, 'mask_apply_plan', { plan_id: planId ?? 'no-plan-0000' }, 'remote');
    const log = await logSince(mark);
    const after = await snapshot(A.id);
    const writes = countRequests(log, 'POST', `/api/files/${A.id}/lock`) + countRequests(log, 'PATCH', `/api/files/${A.id}/annotation`)
      + countRequests(log, 'DELETE', `/api/files/${A.id}/lock`);
    const anyRequest = log.split(/\r?\n/).filter((line) => /^\s*(GET|POST|PATCH|DELETE|PUT) \//.test(line)).length;
    const problems = [];
    if (!planId) problems.push(`remote plan failed (${reachable}): ${oneLine(plan.text)}`);
    if (!apply.isError) problems.push(`apply NOT refused: ${oneLine(apply.text)}`);
    if (!/ALLOW_REMOTE_WRITES|remote/i.test(apply.all)) problems.push('refusal does not mention the remote-write guard');
    if (writes) problems.push(`${writes} lock/PATCH requests reached the server`);
    if (after.revision !== before.revision) problems.push('revision changed');
    info(`remote MCP ${remoteUrl} (health ${reachable}); apply refusal: ${oneLine(apply.text, 200)}; requests during apply: ${anyRequest}`);
    record('11 remote guard', problems.length === 0, problems.length ? problems.join('; ')
      : `apply via ${remoteUrl} refused before any write (${anyRequest} requests of any kind during apply, revision ${after.revision} unchanged); read/plan worked remotely`);
  });

  // 12 ─ secrets
  await check('12 secrets', async () => {
    const secrets = new Map([
      ['admin password', fixture.admin.password],
      ['admin2 password', fixture.admin2.password],
      ...[...harnessSecrets].filter(Boolean).map((value, index) => [`harness cookie/lock token #${index + 1}`, value]),
    ]);
    const sources = [
      ['tool results', JSON.stringify(transcript.map((entry) => entry.result))],
      ['MCP stderr', stderrChunks.map((chunk) => chunk.text).join('')],
    ];
    for (const dir of [stateDir, path.join(OUT_DIR, 'state-remote')]) {
      if (!existsSync(dir)) continue;
      for (const name of readdirSync(dir, { recursive: true })) {
        const file = path.join(dir, String(name));
        if (statSync(file).isFile()) sources.push([`state file ${path.relative(OUT_DIR, file)}`, readFileSync(file, 'utf8')]);
      }
    }
    const leaks = [];
    for (const [sourceName, text] of sources) {
      for (const [secretName, value] of secrets) if (value && text.includes(value)) leaks.push(`${secretName} in ${sourceName}`);
      if (/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/.test(text)) leaks.push(`JWT-like token in ${sourceName}`);
      if (/auth-token=(?!\[redacted\])[^;\s"'\\]{8,}/.test(text)) leaks.push(`auth-token cookie value in ${sourceName}`);
    }
    record('12 secrets', leaks.length === 0, leaks.length ? leaks.join('; ')
      : `${transcript.length} tool results, ${stderrChunks.length} stderr chunks and ${sources.length - 2} state files contain no password, cookie, JWT or lock token`);
  });
}

// ─── optional: editor screenshot (CDP, like canvas-browser-check) ───────
async function editorScreenshot() {
  const { spawn } = await import('node:child_process');
  const { mkdtempSync } = await import('node:fs');
  const chromePath = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  if (!existsSync(chromePath)) { record('optional: editor screenshot', true, `skipped: no Chrome at ${chromePath}`); return; }
  const port = 9400 + Math.floor(Math.random() * 400);
  const profile = mkdtempSync(path.join(os.tmpdir(), 'mcp-e2e-chrome-'));
  const chrome = spawn(chromePath, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    '--window-size=1400,1000', '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' });
  try {
    let target;
    for (let attempt = 0; attempt < 100 && !target; attempt += 1) {
      try { target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json(); } catch { await sleep(150); }
    }
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let nextId = 1;
    const pending = new Map();
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id && pending.has(message.id)) {
        const { resolve, reject } = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) reject(new Error(message.error.message)); else resolve(message.result);
      }
    };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
    await send('Page.enable');
    await send('Network.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 1000, deviceScaleFactor: 1, mobile: false });
    // Second admin views the file (read-only or with its own lock — the run is over, nothing else uses the file).
    await send('Network.setCookie', { name: 'auth-token', value: admin2.cookieValue, domain: 'localhost', path: '/', httpOnly: true });
    await send('Page.navigate', { url: `${BASE}/editor/${fixture.files.A.id}` });
    const started = Date.now();
    let canvases = 0;
    while (Date.now() - started < 120_000) {
      const result = await send('Runtime.evaluate', { expression: 'document.querySelectorAll("canvas").length', returnByValue: true }).catch(() => null);
      canvases = result?.result?.value ?? 0;
      if (canvases > 0) break;
      await sleep(500);
    }
    await sleep(6000);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    const file = path.join(OUT_DIR, 'editor-after-apply.png');
    writeFileSync(file, Buffer.from(shot.data, 'base64'));
    // Leave the editor so it releases any lock it took.
    await send('Page.navigate', { url: 'about:blank' }).catch(() => {});
    await sleep(1500);
    ws.close();
    record('optional: editor screenshot', canvases > 0, `${canvases} canvas element(s); saved ${path.relative(REPO, file)} (look at it: the MCP-written polygons should be drawn)`);
  } finally {
    chrome.kill();
    await sleep(500);
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}

main().catch(async (error) => {
  console.error('run-e2e FAILED:', error?.stack ?? error);
  process.exitCode = 1;
});
