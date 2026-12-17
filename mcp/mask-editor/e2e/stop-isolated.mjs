// Stop the isolated dev server started by start-isolated.mjs — only the PID in e2e/out/server.pid
// (and the processes it spawned). Before killing, check that this PID's command line really is our
// `next dev` from the isolated copy, so a stale PID file can never kill an unrelated process.
//
//   node mcp/mask-editor/e2e/stop-isolated.mjs
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COPY_DIR, PID_FILE } from './lib.mjs';

function commandLine(pid) {
  try {
    if (process.platform === 'win32') {
      return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`], { encoding: 'utf8' }).trim();
    }
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ');
  } catch {
    return '';
  }
}

export async function stopIsolated({ quiet = false } = {}) {
  const log = (...args) => { if (!quiet) console.log('[stop-isolated]', ...args); };
  if (!existsSync(PID_FILE)) { log('no PID file: nothing to stop'); return false; }
  const pid = Number(readFileSync(PID_FILE, 'utf8').trim());
  if (!Number.isInteger(pid) || pid <= 0) { rmSync(PID_FILE, { force: true }); log('bad PID file removed'); return false; }
  const command = commandLine(pid);
  const ours = command.includes('isolated-env.cjs') && command.replaceAll('\\', '/').toLowerCase()
    .includes(path.basename(COPY_DIR).toLowerCase());
  if (!command) {
    log(`PID ${pid} is not running`);
  } else if (!ours) {
    log(`PID ${pid} is not our isolated next dev (command line does not match); NOT killing it`);
    return false;
  } else if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    } catch { /* already gone */ }
    log(`stopped PID ${pid} (and its child processes)`);
  } else {
    try { process.kill(-pid, 'SIGTERM'); } catch { try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ } }
    log(`stopped PID ${pid}`);
  }
  rmSync(PID_FILE, { force: true });
  return true;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  stopIsolated().catch((error) => { console.error('[stop-isolated] FAILED:', error.message); process.exit(1); });
}
