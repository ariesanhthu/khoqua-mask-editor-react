import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AGENT_GUIDE_MARKDOWN, AGENT_TOOLS } from '../../../annotation-tool/src/lib/agent-guide.ts';
import { schemas, TOOL_INFO, type ToolName } from '../src/tools.ts';

test('the app guide (GET /api/agent) lists exactly the tools this server registers, with the same write flag', () => {
  assert.deepEqual(AGENT_TOOLS.map((tool) => tool.name).sort(), Object.keys(schemas).sort());
  for (const tool of AGENT_TOOLS) {
    assert.equal(TOOL_INFO[tool.name as ToolName].annotations.readOnlyHint, !tool.writes, tool.name);
  }
});

test('AGENT_GUIDE.md is the current copy of the app guide (npm run guide:sync)', () => {
  const file = readFileSync(new URL('../AGENT_GUIDE.md', import.meta.url), 'utf8');
  assert.ok(file.endsWith(AGENT_GUIDE_MARKDOWN), 'AGENT_GUIDE.md is stale: run npm run guide:sync');
});
