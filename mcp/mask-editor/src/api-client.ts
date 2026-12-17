import { gzipSync } from 'node:zlib';
import type {
  EditorBootstrap,
  FileListItem,
  LockAcquireResponse,
  PaginatedResponse,
  ProjectSummary,
  SaveDraftRequest,
  SaveDraftResponse,
} from '@/types';
import type { Config } from './config.ts';

/** An HTTP error from the app, already scrubbed of secrets. */
export class ApiError extends Error {
  status: number;
  code: string;
  body: Record<string, unknown>;
  constructor(status: number, code: string, message: string, body: Record<string, unknown> = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

export interface CurrentUser { id: string; displayName: string; role?: string }

export interface ListFilesQuery {
  annotationState?: string;
  lockState?: string;
  groupId?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

const REQUEST_TIMEOUT_MS = 60_000;
/** Bodies over this size are gzipped with the header the app understands (request-body.ts, BODY_ENCODING_HEADER). */
const GZIP_THRESHOLD_BYTES = 1_000_000;

/**
 * Minimal client for the app's Route Handlers. Every `/api/*` call carries `Cookie: auth-token=…` (src/proxy.ts only
 * checks the cookie). A 401 triggers one re-login and one retry. The password, the cookie and every lock token handed
 * out are registered as secrets: `scrub()` removes them from any text before it leaves this process.
 */
export class ApiClient {
  readonly config: Config;
  private cookie: string | null = null;
  private loginPromise: Promise<void> | null = null;
  private secrets = new Set<string>();
  user: CurrentUser | null = null;

  constructor(config: Config) {
    this.config = config;
    if (config.password) this.secrets.add(config.password);
  }

  /** Replaces every known secret in `text`. */
  scrub(text: string): string {
    let result = text;
    for (const secret of this.secrets) {
      if (secret.length >= 4) result = result.split(secret).join('[redacted]');
    }
    return result.replace(/auth-token=[^;\s"']+/gi, 'auth-token=[redacted]');
  }

  registerSecret(value: string | undefined | null) {
    if (value && value.length >= 4) this.secrets.add(value);
  }

  private assertConfigured() {
    if (this.config.problems.length) {
      throw new ApiError(0, 'CONFIG', `MCP configuration problem: ${this.config.problems.join(' ')}`);
    }
  }

  private url(pathname: string): string {
    if (!pathname.startsWith('/api/')) throw new Error('Only /api/* paths are allowed');
    return `${this.config.baseUrl}${pathname}`;
  }

  async login(): Promise<void> {
    if (this.loginPromise) return this.loginPromise;
    this.loginPromise = (async () => {
      this.assertConfigured();
      this.cookie = null;
      let response: Response;
      try {
        response = await fetch(this.url('/api/auth/login'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ username: this.config.username, password: this.config.password }),
          redirect: 'manual',
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch (error) {
        throw new ApiError(0, 'NETWORK', `cannot reach the app at ${this.config.baseUrl}: ${(error as Error).message}`);
      }
      const body = await readJson(response);
      if (response.status === 401 || response.status === 400) {
        throw new ApiError(401, 'UNAUTHORIZED', 'login failed: invalid MASK_EDITOR_USERNAME / MASK_EDITOR_PASSWORD');
      }
      if (!response.ok) throw this.errorFrom(response.status, body);
      const cookies = typeof response.headers.getSetCookie === 'function'
        ? response.headers.getSetCookie()
        : [response.headers.get('set-cookie') ?? ''];
      let token: string | null = null;
      for (const header of cookies) {
        const match = /(?:^|[;,]\s*)auth-token=([^;]+)/.exec(header);
        if (match && match[1]) token = match[1];
      }
      if (!token) throw new ApiError(500, 'UNKNOWN', 'login succeeded but the app returned no auth-token cookie');
      this.registerSecret(token);
      this.cookie = `auth-token=${token}`;
      const user = (body.user ?? {}) as Record<string, unknown>;
      this.user = { id: String(user.id ?? ''), displayName: String(user.displayName ?? this.config.username), role: user.role as string | undefined };
    })();
    try {
      await this.loginPromise;
    } finally {
      this.loginPromise = null;
    }
  }

  private errorFrom(status: number, body: Record<string, unknown>): ApiError {
    const code = typeof body.code === 'string' ? body.code : status === 413 ? 'PAYLOAD_TOO_LARGE' : 'UNKNOWN';
    const message = typeof body.message === 'string' ? body.message : `HTTP ${status}`;
    return new ApiError(status, code, this.scrub(message), body);
  }

  /** Raw request with cookie, one re-login on 401. Returns the Response (body unread) for status >= 200 < 300. */
  async request(method: string, pathname: string, options: { body?: unknown; headers?: Record<string, string> } = {}): Promise<Response> {
    this.assertConfigured();
    if (!this.cookie) await this.login();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const headers: Record<string, string> = { Accept: 'application/json', ...(options.headers ?? {}), Cookie: this.cookie ?? '' };
      let payload: string | Uint8Array | undefined;
      if (options.body !== undefined) {
        const json = JSON.stringify(options.body);
        headers['Content-Type'] = 'application/json';
        if (Buffer.byteLength(json) > GZIP_THRESHOLD_BYTES) {
          payload = gzipSync(json);
          headers['x-body-encoding'] = 'gzip';
        } else {
          payload = json;
        }
      }
      let response: Response;
      try {
        response = await fetch(this.url(pathname), {
          method,
          headers,
          body: payload,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch (error) {
        throw new ApiError(0, 'NETWORK', this.scrub(`request to the app failed: ${(error as Error).message}`));
      }
      if (response.status === 401 && attempt === 0) {
        await response.arrayBuffer().catch(() => undefined);
        await this.login();
        continue;
      }
      if (!response.ok) throw this.errorFrom(response.status, await readJson(response));
      return response;
    }
    throw new ApiError(401, 'UNAUTHORIZED', 'the app rejected the session twice (401)');
  }

  async json<T>(method: string, pathname: string, options: { body?: unknown; headers?: Record<string, string> } = {}): Promise<T> {
    const response = await this.request(method, pathname, options);
    return await readJson(response) as T;
  }

  listProjects() { return this.json<ProjectSummary[]>('GET', '/api/projects'); }

  listFiles(projectId: string, query: ListFilesQuery) {
    const params = new URLSearchParams();
    if (query.annotationState) params.set('annotationState', query.annotationState);
    if (query.lockState) params.set('lockState', query.lockState);
    if (query.groupId) params.set('groupId', query.groupId);
    if (query.search) params.set('search', query.search);
    params.set('page', String(query.page ?? 1));
    params.set('pageSize', String(query.pageSize ?? 50));
    return this.json<PaginatedResponse<FileListItem>>('GET', `/api/projects/${encodeURIComponent(projectId)}/files?${params}`);
  }

  getEditor(fileId: string) {
    return this.json<EditorBootstrap>('GET', `/api/files/${encodeURIComponent(fileId)}/editor`);
  }

  async getImage(fileId: string, imageUrl?: string): Promise<Buffer> {
    const pathname = imageUrl && imageUrl.startsWith('/api/') ? imageUrl : `/api/files/${encodeURIComponent(fileId)}/assets/image`;
    const response = await this.request('GET', pathname, { headers: { Accept: 'image/*' } });
    return Buffer.from(await response.arrayBuffer());
  }

  async acquireLock(fileId: string): Promise<LockAcquireResponse> {
    const result = await this.json<LockAcquireResponse>('POST', `/api/files/${encodeURIComponent(fileId)}/lock`);
    this.registerSecret(result.lockToken);
    return result;
  }

  saveAnnotation(fileId: string, lockToken: string, body: SaveDraftRequest) {
    this.registerSecret(lockToken);
    return this.json<SaveDraftResponse>('PATCH', `/api/files/${encodeURIComponent(fileId)}/annotation`, {
      body,
      headers: { 'X-Annotation-Lock-Token': lockToken },
    });
  }

  async releaseLock(fileId: string, lockToken: string): Promise<void> {
    this.registerSecret(lockToken);
    const response = await this.request('DELETE', `/api/files/${encodeURIComponent(fileId)}/lock`, {
      headers: { 'X-Annotation-Lock-Token': lockToken },
    });
    await response.arrayBuffer().catch(() => undefined);
  }
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text().catch(() => '');
  if (!text) return {};
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : { value: parsed };
  } catch {
    return {};
  }
}
