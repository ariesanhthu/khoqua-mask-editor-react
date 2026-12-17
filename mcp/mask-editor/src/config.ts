import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Package root (mcp/mask-editor), independent of the process cwd. */
export const PACKAGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export interface Config {
  /** Origin + optional base path, without a trailing slash. */
  baseUrl: string;
  username: string;
  password: string;
  allowRemoteWrites: boolean;
  stateDir: string;
  /** Problems found while reading the configuration; tools report them instead of calling the app. */
  problems: string[];
}

type Env = Record<string, string | undefined>;

/**
 * Reads KEY=VALUE lines. Only `MASK_EDITOR_*` keys are taken, so pointing MASK_EDITOR_ENV_FILE at an app env file
 * never pulls database or storage settings into this process. Real environment values are never overridden.
 */
export function parseEnvFile(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match || !match[1].startsWith('MASK_EDITOR_')) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, '');
    }
    values[match[1]] = value;
  }
  return values;
}

export function isLocalHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

export function loadConfig(env: Env = process.env, packageDir = PACKAGE_DIR): Config {
  const merged: Env = { ...env };
  const problems: string[] = [];
  const envFile = env.MASK_EDITOR_ENV_FILE || path.join(packageDir, '.env');
  if (existsSync(envFile)) {
    try {
      for (const [key, value] of Object.entries(parseEnvFile(readFileSync(envFile, 'utf8')))) {
        if (merged[key] === undefined || merged[key] === '') merged[key] = value;
      }
    } catch {
      problems.push('MASK_EDITOR_ENV_FILE could not be read.');
    }
  } else if (env.MASK_EDITOR_ENV_FILE) {
    problems.push('MASK_EDITOR_ENV_FILE points to a file that does not exist.');
  }

  let baseUrl = (merged.MASK_EDITOR_URL || 'http://localhost:3000').trim();
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') problems.push('MASK_EDITOR_URL must be an http(s) URL.');
    if (parsed.username || parsed.password) {
      problems.push('MASK_EDITOR_URL must not contain credentials; use MASK_EDITOR_USERNAME / MASK_EDITOR_PASSWORD.');
    }
    parsed.username = '';
    parsed.password = '';
    parsed.search = '';
    parsed.hash = '';
    baseUrl = parsed.toString().replace(/\/+$/, '');
  } catch {
    problems.push('MASK_EDITOR_URL is not a valid URL.');
  }

  const username = merged.MASK_EDITOR_USERNAME?.trim() ?? '';
  const password = merged.MASK_EDITOR_PASSWORD ?? '';
  if (!username || !password) problems.push('MASK_EDITOR_USERNAME and MASK_EDITOR_PASSWORD must be set (environment or mcp/mask-editor/.env).');

  return {
    baseUrl,
    username,
    password,
    allowRemoteWrites: merged.MASK_EDITOR_ALLOW_REMOTE_WRITES === '1',
    stateDir: path.resolve(merged.MASK_EDITOR_STATE_DIR || path.join(packageDir, '.state')),
    problems,
  };
}

/** Null when writes are allowed; otherwise the reason `mask_apply_plan` must refuse before any HTTP request. */
export function remoteWriteBlockReason(config: Pick<Config, 'baseUrl' | 'allowRemoteWrites'>): string | null {
  if (isLocalHost(config.baseUrl) || config.allowRemoteWrites) return null;
  return `writes to ${hostOf(config.baseUrl)} are blocked: the URL is not localhost and MASK_EDITOR_ALLOW_REMOTE_WRITES is not 1`;
}

export function hostOf(url: string): string {
  try { return new URL(url).host; } catch { return '(invalid URL)'; }
}
