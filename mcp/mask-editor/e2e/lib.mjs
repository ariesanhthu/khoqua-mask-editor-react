// Shared helpers for the isolated end-to-end harness of the Mask Editor MCP (Worker B).
// Everything here talks ONLY to the isolated dev server started by start-isolated.mjs
// (a copy of annotation-tool outside the repo, PGlite + local storage, production variables blanked).
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const E2E_DIR = path.dirname(fileURLToPath(import.meta.url));
export const PKG_DIR = path.resolve(E2E_DIR, '..');
export const REPO = path.resolve(PKG_DIR, '../..');
export const APP_DIR = path.join(REPO, 'annotation-tool');
export const COPY_DIR = path.resolve(process.env.MCP_E2E_COPY || path.resolve(REPO, '../../mcp-e2e-copy'));
export const PORT = 3263;
export const BASE = `http://localhost:${PORT}`;
export const OUT_DIR = path.join(E2E_DIR, 'out');
export const PID_FILE = path.join(OUT_DIR, 'server.pid');
export const SERVER_LOG = path.join(OUT_DIR, 'server.log');
export const FIXTURE_FILE = path.join(OUT_DIR, 'fixture.json');

// The copy must never be (or sit inside) the real app folder: its .env.local points to production.
const inside = (child, parent) => {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
};
if (inside(COPY_DIR, REPO) || inside(APP_DIR, COPY_DIR)) {
  throw new Error(`Refusing: isolated copy ${COPY_DIR} overlaps the repository ${REPO}.`);
}

export function ensureOut() {
  mkdirSync(OUT_DIR, { recursive: true });
  return OUT_DIR;
}

/** sharp from annotation-tool/node_modules (does not depend on Worker A's install). */
export function loadSharp() {
  const require = createRequire(path.join(APP_DIR, 'package.json'));
  return require('sharp');
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function readFixture() {
  if (!existsSync(FIXTURE_FILE)) throw new Error(`No fixture at ${FIXTURE_FILE}; run seed-fixture.mjs first.`);
  return JSON.parse(readFileSync(FIXTURE_FILE, 'utf8'));
}

/**
 * /api/health must say: no database URL (embedded PGlite), no object store, no Drive/OAuth.
 * Throws "NOT ISOLATED" otherwise; callers must stop before any write.
 */
export async function assertIsolated(base = BASE) {
  const url = new URL(base);
  if (url.hostname !== 'localhost' || url.port !== String(PORT)) {
    throw new Error(`Refusing: harness only talks to http://localhost:${PORT}, got ${base}`);
  }
  const response = await fetch(`${base}/api/health`, { cache: 'no-store' });
  const health = await response.json();
  const problems = [];
  if (health?.checks?.database !== false) problems.push('a database URL is configured');
  if (health?.fingerprints?.database !== null) problems.push('database fingerprint is set');
  if (health?.checks?.blob !== false) problems.push('an object store is configured');
  if (health?.fingerprints?.blobStore !== null) problems.push('object store fingerprint is set');
  for (const key of ['driveCredential', 'driveExportFolder', 'googleOAuthConfig']) {
    if (health?.checks?.[key] !== false) problems.push(`${key} is configured`);
  }
  if (problems.length) throw new Error(`NOT ISOLATED (${problems.join('; ')}). Stop: no write was made.`);
  return health;
}

/** Minimal cookie session against the app's API (the app's proxy checks only the auth-token cookie). */
export class Session {
  constructor(base = BASE, name = 'session') {
    this.base = base;
    this.name = name;
    this.cookie = '';
    this.user = null;
  }

  async login(username, password) {
    const response = await fetch(`${this.base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    if (!response.ok) throw new Error(`${this.name}: login failed (${response.status})`);
    const cookie = response.headers.getSetCookie().map((value) => value.split(';')[0])
      .find((value) => value.startsWith('auth-token='));
    if (!cookie) throw new Error(`${this.name}: login returned no auth-token cookie`);
    this.cookie = cookie;
    this.user = (await response.json()).user;
    return this.user;
  }

  /** Raw cookie value, only used to check that it never shows up in MCP output. */
  get cookieValue() {
    return this.cookie.slice('auth-token='.length);
  }

  async request(method, route, { json, body, headers = {}, raw = false } = {}) {
    const response = await fetch(`${this.base}${route}`, {
      method,
      redirect: 'follow',
      headers: {
        Cookie: this.cookie,
        ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: json !== undefined ? JSON.stringify(json) : body,
    });
    if (raw) return response;
    const text = await response.text();
    let data = text;
    try { data = text ? JSON.parse(text) : null; } catch { /* keep text */ }
    return { status: response.status, ok: response.ok, data };
  }

  get(route, options) { return this.request('GET', route, options); }
  post(route, options) { return this.request('POST', route, options); }
  patch(route, options) { return this.request('PATCH', route, options); }
  del(route, options) { return this.request('DELETE', route, options); }

  editor(fileId) { return this.get(`/api/files/${fileId}/editor`); }

  async lock(fileId) {
    const result = await this.post(`/api/files/${fileId}/lock`);
    return result;
  }

  heartbeat(fileId, token) {
    return this.post(`/api/files/${fileId}/lock/heartbeat`, { headers: { 'X-Annotation-Lock-Token': token } });
  }

  unlock(fileId, token) {
    return this.del(`/api/files/${fileId}/lock`, { headers: { 'X-Annotation-Lock-Token': token } });
  }

  saveDraft(fileId, token, body) {
    return this.patch(`/api/files/${fileId}/annotation`, { json: body, headers: { 'X-Annotation-Lock-Token': token } });
  }

  done(fileId, token, body) {
    return this.post(`/api/files/${fileId}/done`, { json: body, headers: { 'X-Annotation-Lock-Token': token } });
  }
}

/** Current polygon list the same way the editor computes it (last POLYGON_SET of annotation or prelabel). */
export function currentPolygons(bootstrap) {
  const operations = bootstrap.annotation
    ? bootstrap.annotation.segmentation?.maskOperations ?? []
    : bootstrap.prelabelOperations ?? [];
  const last = operations.at(-1);
  return last?.type === 'POLYGON_SET' ? last.polygons : [];
}

/** Shoelace area of an outer ring minus its holes, in px². */
export function polygonArea(polygon) {
  const ring = (nodes) => {
    let sum = 0;
    for (let i = 0; i < nodes.length; i += 1) {
      const a = nodes[i];
      const b = nodes[(i + 1) % nodes.length];
      sum += a.x * b.y - b.x * a.y;
    }
    return Math.abs(sum) / 2;
  };
  return ring(polygon.nodes) - (polygon.holes ?? []).reduce((total, hole) => total + ring(hole), 0);
}

export function polygonBbox(polygon) {
  const xs = polygon.nodes.map((node) => node.x);
  const ys = polygon.nodes.map((node) => node.y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
