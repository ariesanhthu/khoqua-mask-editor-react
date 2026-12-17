import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { AGENT_ENDPOINTS, AGENT_GUIDE_MARKDOWN, AGENT_TOOLS, agentGuidePayload } from './agent-guide';

vi.mock('@/lib/auth', () => ({
  requireAuth: vi.fn(async () => ({ userId: 'u1', displayName: 'agent-mcp', role: 'ANNOTATOR' })),
}));

const apiDir = path.join(__dirname, '..', 'app', 'api');

describe('agent guide (GET /api/agent, 2026-12-17)', () => {
  it('every listed endpoint exists as a Route Handler exporting that method', () => {
    for (const endpoint of AGENT_ENDPOINTS) {
      const segments = endpoint.path.replace(/^\/api\//, '').split('/').map((part) => part.replace(/^:(.+)$/, '[$1]'));
      const file = path.join(apiDir, ...segments, 'route.ts');
      expect(existsSync(file), `${endpoint.method} ${endpoint.path} → ${file}`).toBe(true);
      expect(readFileSync(file, 'utf8'), `${endpoint.method} ${endpoint.path}`).toMatch(new RegExp(`export async function ${endpoint.method}\\b`));
    }
  });

  it('only mask_apply_plan writes, and the guide text names every tool', () => {
    expect(AGENT_TOOLS.filter((tool) => tool.writes).map((tool) => tool.name)).toEqual(['mask_apply_plan']);
    expect(new Set(AGENT_TOOLS.map((tool) => tool.name)).size).toBe(AGENT_TOOLS.length);
    for (const tool of AGENT_TOOLS) expect(AGENT_GUIDE_MARKDOWN).toContain(tool.name);
  });

  it('states the user-confirmed limits: no review decision tool, never take over a lock', () => {
    expect(AGENT_GUIDE_MARKDOWN).toMatch(/Không có công cụ Đạt \/ Cần sửa/);
    expect(AGENT_GUIDE_MARKDOWN).toMatch(/Không bao giờ chiếm khóa/);
    expect(AGENT_GUIDE_MARKDOWN).toMatch(/MASK_EDITOR_ALLOW_REMOTE_WRITES/);
  });

  it('route returns JSON with the caller account, or markdown with ?format=markdown', async () => {
    const { GET } = await import('@/app/api/agent/route');
    const json = await GET(new Request('http://localhost/api/agent'));
    expect(json.status).toBe(200);
    expect(json.headers.get('cache-control')).toBe('no-store');
    const body = await json.json();
    expect(body).toEqual({ ...JSON.parse(JSON.stringify(agentGuidePayload())), account: { userId: 'u1', displayName: 'agent-mcp', role: 'ANNOTATOR' } });

    const markdown = await GET(new Request('http://localhost/api/agent?format=markdown'));
    expect(markdown.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(await markdown.text()).toBe(AGENT_GUIDE_MARKDOWN);
  });
});
