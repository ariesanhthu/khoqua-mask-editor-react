import http from 'node:http';
import { gunzipSync } from 'node:zlib';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';
import type { Annotation, AnnotationPolygon, AnnotationState, MaskOperation } from '@/types';

/**
 * In-process stand-in for the app's Route Handlers (auth cookie, /editor, /lock, /annotation, image asset), modelled on
 * annotation-tool/src/app/api/** and lock-service / annotation-service. Listens on 127.0.0.1 with a random port.
 */

export interface FakeLock { userId: string; displayName: string; token: string; expiresAt: string }

export interface FakeFile {
  id: string;
  projectId: string;
  externalKey: string;
  width: number;
  height: number;
  latestRevision: number;
  state: AnnotationState;
  annotation: Annotation | null;
  prelabelOperations?: MaskOperation[];
  lock: FakeLock | null;
}

export interface RecordedRequest {
  method: string;
  path: string;
  headers: http.IncomingHttpHeaders;
  body?: unknown;
}

type HookResult = { status: number; body: unknown } | null | undefined;

export interface FakeUser { id: string; displayName: string; password: string }

export const AGENT: FakeUser = { id: 'u-agent', displayName: 'agent-mcp', password: 'Pw-Agent-Secret-9f3k' };
export const HUMAN: FakeUser = { id: 'u-human', displayName: 'Thu', password: 'Pw-Human-Secret-2x7q' };

export class FakeApp {
  files = new Map<string, FakeFile>();
  requests: RecordedRequest[] = [];
  /** Every auth-token and lock token handed out (tests assert none leaks into tool output). */
  issuedSecrets: string[] = [];
  users: FakeUser[] = [AGENT, HUMAN];
  hooks: {
    lock?: (file: FakeFile) => HookResult;
    patch?: (file: FakeFile, body: Record<string, unknown>) => HookResult;
    release?: (file: FakeFile) => HookResult;
  } = {};
  image: Buffer = Buffer.alloc(0);
  url = '';
  private sessions = new Map<string, string>();
  private server: http.Server | null = null;

  async start(): Promise<string> {
    if (!this.image.length) this.image = await whiteImage(200, 100);
    this.server = http.createServer((request, response) => {
      this.handle(request, response).catch((error: unknown) => {
        response.writeHead(500, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ code: 'UNKNOWN', message: (error as Error).message }));
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.server!.address() as AddressInfo).port}`;
    return this.url;
  }

  async stop() {
    if (!this.server) return;
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server!.close(() => resolve()));
    this.server = null;
  }

  /** Simulates the 24 h JWT expiring: every cookie is rejected with 401 until the next login. */
  expireSessions() { this.sessions.clear(); }

  addFile(file: FakeFile) { this.files.set(file.id, file); }

  /** Another account (or session) saves the file: revision moves on. */
  bumpRevision(fileId: string, polygons?: AnnotationPolygon[]) {
    const file = this.files.get(fileId)!;
    file.latestRevision += 1;
    if (file.annotation) {
      file.annotation = {
        ...file.annotation,
        revision: file.latestRevision,
        segmentation: polygons
          ? { ...file.annotation.segmentation, maskOperations: [{ type: 'POLYGON_SET', polygons }] }
          : file.annotation.segmentation,
      };
    }
  }

  calls(method: string, pattern: RegExp) {
    return this.requests.filter((request) => request.method === method && pattern.test(request.path));
  }

  private json(response: http.ServerResponse, status: number, body: unknown, headers: Record<string, string | string[]> = {}) {
    response.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    response.end(JSON.stringify(body));
  }

  private async handle(request: http.IncomingMessage, response: http.ServerResponse) {
    const url = new URL(request.url ?? '/', 'http://fake');
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    let raw = Buffer.concat(chunks);
    if (request.headers['x-body-encoding'] === 'gzip') raw = gunzipSync(raw);
    const body = raw.length ? JSON.parse(raw.toString('utf8')) as Record<string, unknown> : undefined;
    this.requests.push({ method: request.method ?? 'GET', path: url.pathname + url.search, headers: request.headers, body });

    if (url.pathname.startsWith('/blob/')) {
      response.writeHead(200, { 'Content-Type': 'image/png' });
      response.end(this.image);
      return;
    }
    if (request.method === 'POST' && url.pathname === '/api/auth/login') {
      const user = this.users.find((item) => item.displayName === body?.username && item.password === body?.password);
      if (!user) return this.json(response, 401, { code: 'UNAUTHORIZED', message: 'Invalid credentials' });
      const token = `jwt.${randomBytes(12).toString('hex')}`;
      this.issuedSecrets.push(token);
      this.sessions.set(token, user.id);
      return this.json(response, 200, { user: { id: user.id, displayName: user.displayName, role: 'ANNOTATOR' } }, {
        'Set-Cookie': `auth-token=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`,
      });
    }
    const cookie = /auth-token=([^;]+)/.exec(String(request.headers.cookie ?? ''))?.[1];
    const userId = cookie ? this.sessions.get(cookie) : undefined;
    const user = this.users.find((item) => item.id === userId);
    if (!user) return this.json(response, 401, { code: 'UNAUTHORIZED', message: 'Authentication required' });

    if (request.method === 'GET' && url.pathname === '/api/projects') {
      return this.json(response, 200, [{ id: 'p1', name: 'Khổ qua demo', driveFolderId: '', exportDriveFolderId: '', createdAt: '', updatedAt: '' }]);
    }
    let match = /^\/api\/projects\/([^/]+)\/files$/.exec(url.pathname);
    if (request.method === 'GET' && match) {
      const search = url.searchParams.get('search');
      const states = url.searchParams.get('annotationState')?.split(',');
      const page = Number(url.searchParams.get('page') || 1);
      const pageSize = Number(url.searchParams.get('pageSize') || 20);
      const all = [...this.files.values()].filter((file) => file.projectId === match![1]
        && (!search || file.externalKey.includes(search)) && (!states || states.includes(file.state)));
      const items = all.slice((page - 1) * pageSize, page * pageSize).map((file) => ({
        id: file.id, externalKey: file.externalKey, annotationState: file.state, assetState: 'READY',
        lock: this.liveLock(file) ? { state: 'LOCKED', userId: file.lock!.userId, displayName: file.lock!.displayName, expiresAt: file.lock!.expiresAt } : { state: 'AVAILABLE' },
        group: { id: 'g1', name: 'Nhóm 1' },
        ...(file.annotation ? { labeledBy: { userId: HUMAN.id, displayName: HUMAN.displayName } } : {}),
        latestRevision: file.latestRevision, latestVersionNumber: file.latestRevision,
      }));
      return this.json(response, 200, { items, page, pageSize, total: all.length });
    }
    match = /^\/api\/files\/([^/]+)\/(editor|assets\/image|lock|annotation)$/.exec(url.pathname);
    const file = match ? this.files.get(match[1]) : undefined;
    if (!match || !file) return this.json(response, 404, { code: 'FILE_NOT_FOUND', message: 'File not found' });
    const route = match[2];
    const headerToken = String(request.headers['x-annotation-lock-token'] ?? '');
    const live = this.liveLock(file);

    if (request.method === 'GET' && route === 'editor') {
      const isOwner = Boolean(live && live.userId === user.id && live.token === headerToken);
      return this.json(response, 200, {
        file: { id: file.id, projectId: file.projectId, externalKey: file.externalKey, width: file.width, height: file.height },
        assets: { imageUrl: `/api/files/${file.id}/assets/image?v=abc`, predictionMaskUrl: `/api/files/${file.id}/assets/prediction?v=abc` },
        annotation: file.annotation,
        ...(!file.annotation && file.prelabelOperations ? { prelabelOperations: file.prelabelOperations } : {}),
        readOnly: !isOwner,
        lockedBy: live ? live.displayName : undefined,
        lockedBySelf: Boolean(live && !isOwner && live.userId === user.id),
        lock: isOwner ? { sessionId: 's', lockToken: '', expiresAt: live!.expiresAt } : null,
      });
    }
    if (request.method === 'GET' && route === 'assets/image') {
      response.writeHead(302, { Location: `/blob/${file.id}.png` });
      response.end();
      return;
    }
    if (request.method === 'POST' && route === 'lock') {
      const hooked = this.hooks.lock?.(file);
      if (hooked) return this.json(response, hooked.status, hooked.body);
      if (live && live.userId !== user.id) {
        return this.json(response, 423, { code: 'FILE_LOCKED', message: 'File is currently being edited.',
          lockedBy: { userId: live.userId, displayName: live.displayName }, expiresAt: live.expiresAt });
      }
      const takenOver = Boolean(live && live.userId === user.id);
      const token = `lock.${randomBytes(12).toString('hex')}`;
      this.issuedSecrets.push(token);
      file.lock = { userId: user.id, displayName: user.displayName, token, expiresAt: new Date(Date.now() + 300_000).toISOString() };
      return this.json(response, 200, { sessionId: 's1', lockToken: token, expiresAt: file.lock.expiresAt, baseRevision: file.latestRevision, takenOver });
    }
    if (request.method === 'PATCH' && route === 'annotation') {
      const hooked = this.hooks.patch?.(file, body ?? {});
      if (hooked) return this.json(response, hooked.status, hooked.body);
      if (!live || live.userId !== user.id || live.token !== headerToken) {
        return this.json(response, 409, { code: 'LOCK_LOST', message: 'Your edit lock is no longer active.' });
      }
      if (body?.baseRevision !== file.latestRevision) {
        return this.json(response, 409, { code: 'REVISION_CONFLICT', serverRevision: file.latestRevision });
      }
      const segmentation = body.segmentation as Record<string, unknown>;
      const previous = (file.annotation?.segmentation ?? {}) as unknown as Record<string, unknown>;
      file.latestRevision += 1;
      file.state = 'DRAFT';
      file.annotation = {
        datasetFileId: file.id,
        revision: file.latestRevision,
        segmentation: { ...previous, ...segmentation, wartPoints: (segmentation.wartPoints ?? previous.wartPoints) } as unknown as Annotation['segmentation'],
        breakpoints: body.breakpoints as Annotation['breakpoints'],
        lastEditedBy: user.id,
        updatedAt: new Date().toISOString(),
        status: 'DRAFT',
      };
      return this.json(response, 200, { revision: file.latestRevision, savedAt: file.annotation.updatedAt });
    }
    if (request.method === 'DELETE' && route === 'lock') {
      const hooked = this.hooks.release?.(file);
      if (hooked) return this.json(response, hooked.status, hooked.body);
      if (!live || live.userId !== user.id || live.token !== headerToken) {
        return this.json(response, 409, { code: 'LOCK_LOST', message: 'Lock not found or invalid' });
      }
      file.lock = null;
      return this.json(response, 200, { released: true });
    }
    return this.json(response, 404, { code: 'NOT_FOUND', message: 'No such route' });
  }

  private liveLock(file: FakeFile): FakeLock | null {
    return file.lock && new Date(file.lock.expiresAt) > new Date() ? file.lock : null;
  }
}

export async function whiteImage(width: number, height: number): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 255, g: 255, b: 255 } } }).png().toBuffer();
}
