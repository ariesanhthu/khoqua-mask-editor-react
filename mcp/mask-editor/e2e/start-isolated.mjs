// Start an ISOLATED copy of annotation-tool on http://localhost:3263 (Worker B harness).
//
//   node mcp/mask-editor/e2e/start-isolated.mjs [--keep-data]
//
// 1. Syncs src/, public/ and the root config files of annotation-tool into MCP_E2E_COPY
//    (default F:/ANHTHU/0000000000-kltn-workspace/mcp-e2e-copy), never any .env* file, and links
//    node_modules to annotation-tool/node_modules (junction). Removes .next (stale bundle pitfall,
//    AGENT_GUIDE §8). Without --keep-data it also wipes the copy's PGlite data and storage.
// 2. Starts `next dev --webpack -p 3263` from the copy (Turbopack panics on the node_modules junction:
//    "points out of the filesystem root") with every production variable blanked to '' through a
//    --require preload (AGENT_GUIDE §8: @next/env does not override empty strings; `-r` breaks NODE_OPTIONS),
//    PGLITE_DATA_PATH=<copy>/data/pglite, ANNOTATION_STORAGE_PATH=<copy>/storage.
// 3. Writes the server PID to e2e/out/server.pid and the log to e2e/out/server.log.
// 4. Waits for /api/health and checks it shows no database / object store / Drive configured.
//    If not isolated, it kills the server it started and exits 1 before anything else runs.
import { spawn } from 'node:child_process';
import {
  cpSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  APP_DIR, BASE, COPY_DIR, OUT_DIR, PID_FILE, PORT, SERVER_LOG, assertIsolated, ensureOut, sleep,
} from './lib.mjs';
import { stopIsolated } from './stop-isolated.mjs';

const ROOT_FILES = [
  'package.json', 'tsconfig.json', 'next.config.ts', 'postcss.config.mjs', 'eslint.config.mjs',
  'next-env.d.ts', 'AGENTS.md', 'vitest.config.mts',
];

const ALWAYS_BLANK = [
  'DATABASE_URL', 'DATABASE_URL_UNPOOLED', 'POSTGRES_URL', 'POSTGRES_URL_NON_POOLING', 'POSTGRES_PRISMA_URL',
  'POSTGRES_URL_NO_SSL', 'POSTGRES_HOST', 'POSTGRES_USER', 'POSTGRES_PASSWORD', 'POSTGRES_DATABASE',
  'PGHOST', 'PGUSER', 'PGPASSWORD', 'PGDATABASE', 'NEON_DATABASE_URL',
  'BLOB_READ_WRITE_TOKEN', 'BLOB_STORE_ID', 'STORAGE_BACKEND',
  'R2_ENDPOINT', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY',
  'GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON', 'GOOGLE_DRIVE_EXPORT_FOLDER_ID',
  'GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET', 'GOOGLE_OAUTH_REDIRECT_URI',
  'SECRET_KEY', 'BOOTSTRAP_ADMIN_NAME', 'BOOTSTRAP_ADMIN_EMAIL', 'BOOTSTRAP_ADMIN_PASSWORD',
  'VERCEL', 'VERCEL_ENV', 'VERCEL_URL', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID',
];
// Isolation values we set ourselves, or harmless tuning knobs from .env.example.
const NOT_BLANKED = new Set(['PGLITE_DATA_PATH', 'ANNOTATION_STORAGE_PATH', 'LOCK_TTL_SECONDS', 'LOCK_HEARTBEAT_SECONDS', 'NODE_ENV']);

/** Variable names to blank: fixed list + every key of annotation-tool/.env.example + matching names in our env. */
export function blankedVariables() {
  const names = new Set(ALWAYS_BLANK);
  const example = path.join(APP_DIR, '.env.example');
  if (existsSync(example)) {
    for (const line of readFileSync(example, 'utf8').split(/\r?\n/)) {
      const match = /^\s*(?:#\s*)?([A-Z][A-Z0-9_]*)\s*=/.exec(line);
      if (match) names.add(match[1]);
    }
  }
  for (const name of Object.keys(process.env)) {
    if (/^(DATABASE|POSTGRES|PG|NEON|BLOB|R2_|GOOGLE|VERCEL|CLOUDFLARE|BOOTSTRAP_ADMIN|SECRET_KEY)/i.test(name)) names.add(name.toUpperCase());
  }
  for (const name of NOT_BLANKED) names.delete(name);
  return [...names].sort();
}

function syncCopy({ keepData }) {
  mkdirSync(COPY_DIR, { recursive: true });
  const rootEnv = readdirSync(COPY_DIR).filter((name) => name.startsWith('.env'));
  if (rootEnv.length) throw new Error(`Refusing: ${COPY_DIR} contains ${rootEnv.join(', ')}; remove it by hand first.`);
  const noEnv = (source) => !path.basename(source).startsWith('.env');
  for (const dir of ['src', 'public']) {
    rmSync(path.join(COPY_DIR, dir), { recursive: true, force: true });
    cpSync(path.join(APP_DIR, dir), path.join(COPY_DIR, dir), { recursive: true, filter: noEnv });
  }
  for (const file of ROOT_FILES) {
    const source = path.join(APP_DIR, file);
    if (existsSync(source)) cpSync(source, path.join(COPY_DIR, file));
  }
  // Copy-only patch (same as review-fix-copy): keep PGlite external, otherwise webpack bundles its wasm loader and
  // POST /api/seed dies with "path argument must be ... URL. Received an instance of URL" (cross-realm URL).
  const configFile = path.join(COPY_DIR, 'next.config.ts');
  const config = readFileSync(configFile, 'utf8');
  if (!config.includes('serverExternalPackages')) {
    if (!/reactCompiler: true,/.test(config)) throw new Error('next.config.ts changed shape; update the copy-only PGlite patch in start-isolated.mjs');
    writeFileSync(configFile, config.replace('reactCompiler: true,',
      'reactCompiler: true,\n  // mcp-e2e isolated copy only: keep PGlite external so webpack does not bundle its wasm loader.\n  serverExternalPackages: ["@electric-sql/pglite"],'));
  }
  // Webpack dev server serves the old bundle after the src tree is replaced (AGENT_GUIDE §8).
  rmSync(path.join(COPY_DIR, '.next'), { recursive: true, force: true });
  if (!keepData) {
    for (const dir of ['data', 'storage', 'annotation-storage']) rmSync(path.join(COPY_DIR, dir), { recursive: true, force: true });
  }
  // PGlite does not create the parent folder of PGLITE_DATA_PATH (AGENT_GUIDE §8).
  mkdirSync(path.join(COPY_DIR, 'data', 'pglite'), { recursive: true });
  mkdirSync(path.join(COPY_DIR, 'storage'), { recursive: true });
  const modules = path.join(COPY_DIR, 'node_modules');
  if (!existsSync(modules)) symlinkSync(path.join(APP_DIR, 'node_modules'), modules, 'junction');
}

function writePreload(names) {
  const values = Object.fromEntries(names.map((name) => [name, '']));
  values.PGLITE_DATA_PATH = path.join(COPY_DIR, 'data', 'pglite');
  values.ANNOTATION_STORAGE_PATH = path.join(COPY_DIR, 'storage');
  const file = path.join(COPY_DIR, 'isolated-env.cjs');
  writeFileSync(file, `// Generated by mcp/mask-editor/e2e/start-isolated.mjs: blank production variables before Next loads env.\n`
    + `const values = ${JSON.stringify(values, null, 2)};\n`
    + 'for (const [key, value] of Object.entries(values)) process.env[key] = value;\n');
  return { file, values };
}

async function answers() {
  try {
    await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(2000) });
    return true;
  } catch {
    return false;
  }
}

export async function startIsolated({ keepData = false, quiet = false } = {}) {
  const log = (...args) => { if (!quiet) console.log('[start-isolated]', ...args); };
  ensureOut();
  if (await answers()) {
    throw new Error(`Something already answers on ${BASE}. Run stop-isolated.mjs (only stops our PID) or free port ${PORT}.`);
  }
  syncCopy({ keepData });
  const names = blankedVariables();
  const { file: preload, values } = writePreload(names);
  log(`copy synced to ${COPY_DIR}; ${names.length} production variables blanked`);
  const env = { ...process.env, ...values };
  delete env.NODE_ENV;
  const nextBin = path.join(COPY_DIR, 'node_modules', 'next', 'dist', 'bin', 'next');

  // Observed once (2026-12-17): the dev server printed "Ready" and exited on its own within seconds; a second
  // launch worked. So: one retry when the process exits by itself, never when it is just slow.
  let child;
  let health = null;
  let started;
  for (let attempt = 1; attempt <= 2 && !health; attempt += 1) {
    const logFd = openSync(SERVER_LOG, attempt === 1 ? 'w' : 'a');
    child = spawn(process.execPath, [`--require=${preload.replaceAll('\\', '/')}`, nextBin, 'dev', '--webpack', '-p', String(PORT)], {
      cwd: COPY_DIR, env, detached: true, stdio: ['ignore', logFd, logFd], windowsHide: true,
    });
    let exitInfo = null;
    child.on('exit', (code, signal) => { exitInfo = `exit code ${code}, signal ${signal}`; });
    child.unref();
    writeFileSync(PID_FILE, String(child.pid));
    log(`next dev started, PID ${child.pid} (log ${SERVER_LOG})${attempt > 1 ? ' [retry]' : ''}`);

    started = Date.now();
    while (Date.now() - started < 240_000) {
      if (exitInfo) break;
      try {
        const response = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(60_000) });
        if (response.status === 200 || response.status === 503) { health = await response.json(); break; }
      } catch { /* still compiling */ }
      await sleep(1000);
    }
    if (health) break;
    await stopIsolated({ quiet: true });
    const tail = readFileSync(SERVER_LOG, 'utf8').split(/\r?\n/).slice(-15).join('\n');
    const message = `Isolated server did not answer /api/health after ${Math.round((Date.now() - started) / 1000)} s`
      + ` (${exitInfo ?? 'still running'}); see ${SERVER_LOG}\n${tail}`;
    if (!exitInfo || attempt === 2) throw new Error(message);
    log(`server exited by itself (${exitInfo}); retrying once`);
    await sleep(2000);
  }
  try {
    await assertIsolated(BASE);
  } catch (error) {
    await stopIsolated({ quiet: true });
    throw error;
  }
  log(`health OK and isolated: database=${health.checks.database} blob=${health.checks.blob} `
    + `fingerprints=${JSON.stringify(health.fingerprints)} (${Math.round((Date.now() - started) / 1000)} s)`);
  return { pid: child.pid, health, outDir: OUT_DIR };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startIsolated({ keepData: process.argv.includes('--keep-data') }).catch((error) => {
    console.error('[start-isolated] FAILED:', error.message);
    process.exit(1);
  });
}
