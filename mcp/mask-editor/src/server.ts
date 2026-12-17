import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ApiClient } from './api-client.ts';
import { hostOf, isLocalHost, loadConfig, type Config } from './config.ts';
import { PlanStore } from './plans.ts';
import { createTools, errorResult, schemas, TOOL_INFO, type ToolName, type ToolResult } from './tools.ts';
import { WriteLog } from './write-log.ts';

const INSTRUCTIONS = `Bitter Melon mask editor (khổ qua annotation app). Polygons: r<n> = ridge (vết gợn), w<n> = wart (u vấu).
Coordinates are image pixels (origin top-left). Typical flow: mask_list_projects → mask_list_files → mask_file_info (always first
for a file) → mask_find_suspects → mask_view (look before changing anything) → mask_plan_edits (does not write) →
mask_apply_plan (WRITES one revision) → mask_write_log / mask_undo. Only mask_apply_plan writes. It refuses files open in any
session, never takes over a lock, and turns REVIEW/DONE images into DRAFT. There is no review decision tool: approving or
rejecting stays with people on the /review page. Full agent guide (recipes, safety rules, errors): GET /api/agent?format=markdown
on the app, or mcp/mask-editor/AGENT_GUIDE.md.`;

function createServer(config: Config) {
  const api = new ApiClient(config);
  const tools = createTools({ config, api, plans: new PlanStore(), log: new WriteLog(config.stateDir) });
  const server = new McpServer({ name: 'mask-editor', version: '0.1.0' }, { instructions: INSTRUCTIONS });

  const scrubResult = (result: ToolResult): ToolResult => ({
    ...result,
    content: result.content.map((item) => (item.type === 'text' ? { ...item, text: api.scrub(item.text) } : item)),
  });

  for (const name of Object.keys(schemas) as ToolName[]) {
    const info = TOOL_INFO[name];
    const handler = tools[name] as (args: unknown) => Promise<ToolResult>;
    server.registerTool(name, {
      title: info.title,
      description: info.description,
      inputSchema: schemas[name],
      annotations: { title: info.title, ...info.annotations },
    }, async (args: unknown) => {
      let result: ToolResult;
      try {
        result = await handler(args ?? {});
      } catch (error) {
        result = errorResult(error);
      }
      return scrubResult(result) as never;
    });
  }
  return { server, api };
}

async function main() {
  const config = loadConfig();
  const { server } = createServer(config);
  await server.connect(new StdioServerTransport());
  // stderr only (stdout is the MCP channel); never prints credentials.
  const problems = config.problems.length ? ` · configuration problems: ${config.problems.join(' ')}` : '';
  process.stderr.write(`mask-editor MCP ready · app ${hostOf(config.baseUrl)}${isLocalHost(config.baseUrl) ? ' (local)' : ' (remote: writes '
    + (config.allowRemoteWrites ? 'ALLOWED' : 'blocked') + ')'}${problems}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`mask-editor MCP failed to start: ${(error as Error).message}\n`);
  process.exit(1);
});
