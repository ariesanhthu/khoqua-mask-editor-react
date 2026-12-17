// Seed the ISOLATED server (start-isolated.mjs) with synthetic data for the MCP end-to-end run.
//
//   node mcp/mask-editor/e2e/seed-fixture.mjs
//
// Refuses unless /api/health on http://localhost:3263 shows no database / object store / Drive.
// Then: POST /api/seed (dev-only route, isolated DB), login as the seeded admin, create a second ADMIN
// ("another person holding the lock"), import two synthetic 800×600 JPEGs with prelabel polygons:
//   E2E_MCP_A  UNSTARTED, source prelabel (checks 2–11)
//   E2E_MCP_B  saved once by the second admin WITH wart points + legacy breakpoints (preservation check)
// Planted polygons: r1/r2 touching rectangles, w1 with a hole, w2 tiny (4.5 px²), r3 symmetric self-intersecting
// bow-tie (signed area 0), r6 asymmetric self-intersecting bow-tie.
// (Out-of-bounds vertices cannot be planted: the app's prelabel import rejects them.)
// Writes ids + synthetic credentials to e2e/out/fixture.json (gitignored, isolated DB only).
import crypto from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BASE, FIXTURE_FILE, Session, assertIsolated, ensureOut, loadSharp } from './lib.mjs';

export const WIDTH = 800;
export const HEIGHT = 600;
const SEEDED_ADMIN = { username: 'Admin', password: 'admin123' }; // fixed by src/app/api/seed/route.ts

const id = () => crypto.randomUUID();
const ring = (points) => points.map(([x, y]) => ({ id: id(), x, y }));

/** Polygons with fresh ids. Geometry is fixed so run-e2e.mjs can compute exact expectations. */
export function fixturePolygons() {
  return [
    { id: id(), label: 'r1', nodes: ring([[100, 100], [300, 100], [300, 300], [100, 300]]), meta: { semantic: 'main_flesh_band', source: 'model' } },
    { id: id(), label: 'r2', nodes: ring([[300, 100], [500, 100], [500, 300], [300, 300]]), meta: { semantic: 'main_flesh_band', source: 'model' } },
    {
      id: id(), label: 'w1',
      nodes: ring([[550, 320], [750, 320], [750, 520], [550, 520]]),
      holes: [ring([[600, 370], [700, 370], [700, 470], [600, 470]])],
      meta: { semantic: 'wart_flesh', source: 'model' },
    },
    { id: id(), label: 'w2', nodes: ring([[60, 520], [63, 520], [60, 523]]), meta: { semantic: 'wart_flesh', source: 'model' } },
    // Symmetric bow-tie: signed (shoelace) area 0, filled area 5000 px².
    { id: id(), label: 'r3', nodes: ring([[150, 380], [250, 480], [250, 380], [150, 480]]), meta: { semantic: 'main_flesh_band', source: 'model' } },
    // Asymmetric bow-tie: signed area 1000 px², edges cross → must be a `self_intersection` row.
    { id: id(), label: 'r6', nodes: ring([[600, 60], [700, 160], [700, 80], [600, 160]]), meta: { semantic: 'main_flesh_band', source: 'model' } },
  ];
}

async function syntheticImage(polygons) {
  const sharp = loadSharp();
  const path = (nodes) => `M ${nodes.map((node) => `${node.x} ${node.y}`).join(' L ')} Z`;
  const shapes = polygons.map((polygon) => `<path fill-rule="evenodd" fill="rgb(70,160,70)" d="${path(polygon.nodes)} ${(polygon.holes ?? []).map(path).join(' ')}"/>`);
  const blobs = [[420, 520, 60, 35], [700, 120, 45, 70], [60, 80, 30, 25]]
    .map(([cx, cy, rx, ry]) => `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="rgb(90,180,80)"/>`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">${blobs.join('')}${shapes.join('')}</svg>`;
  return sharp({ create: { width: WIDTH, height: HEIGHT, channels: 3, background: { r: 92, g: 70, b: 48 } } })
    .composite([{ input: Buffer.from(svg) }])
    .jpeg({ quality: 90 })
    .toBuffer();
}

function prelabel(polygons) {
  return {
    schemaVersion: 'bitter-melon-prelabel-1.1',
    coordinateSpace: 'image_pixels',
    width: WIDTH,
    height: HEIGHT,
    maskOperations: [{ type: 'POLYGON_SET', polygons }],
  };
}

async function importImage(admin, projectId, externalKey, polygons) {
  const form = new FormData();
  form.append('meta', JSON.stringify({ externalKey, group: 'e2e-mcp' }));
  form.append('image', new Blob([await syntheticImage(polygons)], { type: 'image/jpeg' }), `${externalKey}.jpg`);
  form.append('prelabel', new Blob([JSON.stringify(prelabel(polygons))], { type: 'application/json' }), `${externalKey}.json`);
  const result = await admin.post(`/api/projects/${projectId}/import`, { body: form });
  if (!result.ok) throw new Error(`import ${externalKey} failed: ${result.status} ${JSON.stringify(result.data)}`);
  return result.data.fileId;
}

export async function seedFixture({ quiet = false } = {}) {
  const log = (...args) => { if (!quiet) console.log('[seed-fixture]', ...args); };
  ensureOut();
  await assertIsolated(BASE); // before ANY write
  const seed = await fetch(`${BASE}/api/seed`, { method: 'POST' });
  if (!seed.ok) throw new Error(`/api/seed failed: ${seed.status}`);
  const { projectId } = await seed.json();
  log(`seeded isolated DB, project ${projectId}`);

  const admin = new Session(BASE, 'admin');
  await admin.login(SEEDED_ADMIN.username, SEEDED_ADMIN.password);

  const admin2Credentials = { username: 'E2E Admin 2', email: 'admin2@e2e.local', password: crypto.randomBytes(12).toString('base64url') };
  const created = await admin.post('/api/users', {
    json: { displayName: admin2Credentials.username, email: admin2Credentials.email, password: admin2Credentials.password, role: 'ADMIN' },
  });
  if (created.status !== 201) throw new Error(`creating second admin failed: ${created.status} (fresh DB expected; run start-isolated without --keep-data)`);
  const admin2 = new Session(BASE, 'admin2');
  await admin2.login(admin2Credentials.username, admin2Credentials.password);

  const polygonsA = fixturePolygons();
  const fileA = await importImage(admin, projectId, 'E2E_MCP_A', polygonsA);
  const polygonsB = fixturePolygons();
  const fileB = await importImage(admin, projectId, 'E2E_MCP_B', polygonsB);

  // File B: a human (second admin) saved it once with wart points and legacy breakpoints.
  const wartPoints = { state: 'ANNOTATED', points: [{ id: id(), x: 150, y: 150 }, { id: id(), x: 400, y: 200 }, { id: id(), x: 650, y: 420 }] };
  const breakpoints = { state: 'ANNOTATED', points: [{ id: id(), x: 120, y: 250 }] };
  const lock = await admin2.lock(fileB);
  if (!lock.ok) throw new Error(`lock B failed: ${lock.status}`);
  try {
    const saved = await admin2.saveDraft(fileB, lock.data.lockToken, {
      baseRevision: lock.data.baseRevision,
      segmentation: { humanAction: 'MODIFIED', wartPoints, maskOperations: [{ type: 'POLYGON_SET', polygons: polygonsB }] },
      breakpoints,
    });
    if (!saved.ok) throw new Error(`save B failed: ${saved.status} ${JSON.stringify(saved.data)}`);
  } finally {
    await admin2.unlock(fileB, lock.data.lockToken);
  }

  const fixture = {
    base: BASE,
    projectId,
    width: WIDTH,
    height: HEIGHT,
    admin: SEEDED_ADMIN,
    admin2: admin2Credentials,
    files: {
      A: { id: fileA, externalKey: 'E2E_MCP_A', polygons: polygonsA },
      B: { id: fileB, externalKey: 'E2E_MCP_B', polygons: polygonsB, wartPoints, breakpoints },
    },
  };
  writeFileSync(FIXTURE_FILE, JSON.stringify(fixture, null, 2));
  log(`imported E2E_MCP_A (${fileA}) and E2E_MCP_B (${fileB}); second admin created; fixture -> ${FIXTURE_FILE}`);
  return fixture;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  seedFixture().catch((error) => { console.error('[seed-fixture] FAILED:', error.message); process.exit(1); });
}
