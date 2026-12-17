# Mask Editor MCP: isolated end-to-end harness

Drives the real MCP server over stdio against an **isolated copy** of the app. Production is never touched:
`annotation-tool/.env.local` points to production Postgres/Blob/Drive, so the dev server never runs inside the repo.

```bash
# from the repo root; Node 22, Chrome optional (screenshot)
node mcp/mask-editor/e2e/run-e2e.mjs                 # start fresh copy → seed → checks → stop (≈ 2 min)
node mcp/mask-editor/e2e/run-e2e.mjs --no-browser    # skip the headless-Chrome editor screenshot
node mcp/mask-editor/e2e/run-e2e.mjs --keep-server   # leave the isolated server running afterwards

# the same steps one by one
node mcp/mask-editor/e2e/start-isolated.mjs [--keep-data]
node mcp/mask-editor/e2e/seed-fixture.mjs
node mcp/mask-editor/e2e/run-e2e.mjs --reuse        # needs a freshly seeded fixture
node mcp/mask-editor/e2e/stop-isolated.mjs
```

| File | What it does |
| --- | --- |
| `start-isolated.mjs` | Copies `src`, `public` and the root config files of `annotation-tool` to `../../mcp-e2e-copy` (override with `MCP_E2E_COPY`), never `.env*`; links `node_modules` (junction); patches the copy's `next.config.ts` with `serverExternalPackages: ["@electric-sql/pglite"]` (webpack otherwise breaks PGlite); starts `next dev --webpack -p 3263` (Turbopack refuses the junction) with every production variable blanked to `''` via a `--require` preload, PGlite in `<copy>/data/pglite`, storage in `<copy>/storage`. Writes `out/server.pid`, `out/server.log`. Refuses to continue unless `/api/health` shows no database, object store or Drive. |
| `seed-fixture.mjs` | `POST /api/seed` (isolated only), creates a second ADMIN, imports two synthetic 800×600 JPEGs with prelabel polygons (touching `r1`/`r2`, `w1` with a hole, tiny `w2`, self-intersecting `r3`/`r6`); file B gets wart points + legacy breakpoints from a human save. Writes `out/fixture.json` (synthetic credentials, gitignored). |
| `run-e2e.mjs` | Spawns the MCP exactly as `REPO/.mcp.json` `mask-editor` says (cwd = repo), runs the checks below, prints PASS/FAIL, exits 1 on any FAIL. Writes `out/results.json`, `out/transcript.json`, `out/view*.jpg`, `out/plan-preview.jpg`, `out/editor-after-apply.png`. |
| `stop-isolated.mjs` | Kills only the PID in `out/server.pid` (and its children), after checking its command line is our isolated `next dev`. |

Checks: 0 `.mcp.json` entry · 1 tools + annotations · 2 list/info vs fixture · 2b exact coordinates · 3 suspects ·
4 view JPEG · 5 plan writes nothing · 5b invalid plans rejected whole, preview · 6 apply = expected after-state, DRAFT,
lock released, single use · 6b wart points/breakpoints preserved · 7a/7b lock held by another admin / same account in
another session → refused, their lock untouched, no `POST /lock` sent · 8 stale plan refused · 9 write log, undo refused
after someone else's edit, undo restores exactly · 10 REVIEW → DRAFT warning and result · 11 LAN URL without
`MASK_EDITOR_ALLOW_REMOTE_WRITES` → refused with zero requests · 12 no password/cookie/JWT/lock token in any tool
result, MCP stderr or write log · optional editor screenshot.

Not covered: lock release after a failed `PATCH` (no way to make the app reject a valid plan's body), the
`takenOver` race, Neon/Vercel Blob/R2 storage, real prelabel data, Linux/macOS.
