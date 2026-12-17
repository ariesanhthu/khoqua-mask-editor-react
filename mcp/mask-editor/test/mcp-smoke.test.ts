import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { AGENT, FakeApp } from './fake-app.ts';
import { savedFile } from './fixtures.ts';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

const READ_TOOLS = ['mask_list_projects', 'mask_list_files', 'mask_file_info', 'mask_view', 'mask_get_polygons', 'mask_find_suspects', 'mask_write_log'];
const PLAN_TOOLS = ['mask_plan_edits', 'mask_undo'];

test('MCP smoke: the .mcp.json command starts the server over stdio; 10 tools with annotations; read tools answer', async () => {
  const app = new FakeApp();
  const url = await app.start();
  app.addFile(savedFile());
  const stateDir = await mkdtemp(path.join(tmpdir(), 'mask-editor-mcp-smoke-'));
  // Exactly the registration Claude Code uses, started from the repo root (MASK_EDITOR_URL is what ${…} expands to).
  const entry = JSON.parse(await readFile(path.join(REPO, '.mcp.json'), 'utf8')).mcpServers['mask-editor'];
  const transport = new StdioClientTransport({
    command: entry.command,
    args: entry.args,
    cwd: REPO,
    env: {
      ...getDefaultEnvironment(),
      MASK_EDITOR_URL: url,
      MASK_EDITOR_USERNAME: AGENT.displayName,
      MASK_EDITOR_PASSWORD: AGENT.password,
      MASK_EDITOR_STATE_DIR: stateDir,
    },
    stderr: 'pipe',
  });
  let stderr = '';
  transport.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8'); });
  const client = new Client({ name: 'smoke-test', version: '1.0.0' });
  const texts: string[] = [];
  const collect = (result: Awaited<ReturnType<Client['callTool']>>) => {
    for (const item of result.content as Array<{ type: string; text?: string; data?: string }>) texts.push(item.text ?? item.data ?? '');
    return result;
  };
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((tool) => tool.name).sort(), [...READ_TOOLS, ...PLAN_TOOLS, 'mask_apply_plan'].sort());
    for (const tool of tools) {
      assert.equal((tool.inputSchema as { additionalProperties?: unknown }).additionalProperties, false, `${tool.name} rejects unknown keys`);
      assert.match(tool.description ?? '', /Read-only|Does NOT write|WRITES/, `${tool.name} says whether it writes`);
      if (tool.name === 'mask_apply_plan') {
        assert.equal(tool.annotations?.readOnlyHint, false);
        assert.equal(tool.annotations?.destructiveHint, true);
        assert.equal(tool.annotations?.idempotentHint, false);
      } else {
        assert.equal(tool.annotations?.readOnlyHint, true, `${tool.name} is read-only`);
      }
    }

    const call = async (name: string, args: Record<string, unknown>) => collect(await client.callTool({ name, arguments: args }));
    const first = (result: Awaited<ReturnType<typeof call>>) => String((result.content as Array<{ text?: string }>)[0].text);
    assert.match(first(await call('mask_list_projects', {})), /p1/);
    assert.match(first(await call('mask_list_files', { project_id: 'p1' })), /f-saved/);
    assert.match(first(await call('mask_file_info', { file_id: 'f-saved' })), /polygon source: saved/);
    const view = await call('mask_view', { file_id: 'f-saved', crop_polygon_id: 'wart_3' });
    assert.equal((view.content as Array<{ type: string; mimeType?: string }>)[0].mimeType, 'image/jpeg');
    assert.match(first(await call('mask_get_polygons', { file_id: 'f-saved', polygon_ids: ['wart_3'] })), /"label":"w1"/);
    assert.match(first(await call('mask_find_suspects', { file_id: 'f-saved' })), /annotations only/);
    assert.match(first(await call('mask_write_log', {})), /No writes logged/);
    const plan = await call('mask_plan_edits', { file_id: 'f-saved', edits: [{ op: 'relabel', id: 'wart_3', label: 'w2' }] });
    assert.match(first(plan), /plan_id: /);
    const undo = await call('mask_undo', { write_id: 'unknown' });
    assert.equal(undo.isError, true);
    const apply = await call('mask_apply_plan', { plan_id: 'no-such-plan' });
    assert.equal(apply.isError, true);
    assert.equal(app.calls('PATCH', /annotation$/).length + app.calls('POST', /\/lock$/).length, 0, 'no write happened');

    let rejected = false;
    try {
      const bad = await client.callTool({ name: 'mask_file_info', arguments: { file_id: 'f-saved', extra: true } });
      rejected = bad.isError === true;
    } catch {
      rejected = true;
    }
    assert.ok(rejected, 'unknown argument keys are rejected');
  } finally {
    await client.close().catch(() => undefined);
    await app.stop();
    await rm(stateDir, { recursive: true, force: true });
  }
  assert.match(stderr, /mask-editor MCP ready · app 127\.0\.0\.1:\d+ \(local\)/);
  for (const secret of [AGENT.password, ...app.issuedSecrets]) {
    assert.ok(!stderr.includes(secret), 'secret in server stderr');
    for (const value of texts) assert.ok(!value.includes(secret), 'secret in a tool result');
  }
});
