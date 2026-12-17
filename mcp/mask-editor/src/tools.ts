import { z } from 'zod';
import type {
  AnnotationPolygon, AnnotationState, EditorBootstrap, FileListItem, LockAcquireResponse, SaveDraftRequest,
} from '@/types';
import { validWartPoints } from '../../../annotation-tool/src/lib/wart-points.ts';
import { ApiError, type ApiClient } from './api-client.ts';
import { hostOf, remoteWriteBlockReason, type Config } from './config.ts';
import { applyEdits, describeChange, EditError, type ChangeRow, type EditOp, type PlanComputation } from './edits.ts';
import { PlanStore, type Plan } from './plans.ts';
import { currentPolygons, fmtBox, polygonStats, resolvePolygonId, round1, type CurrentPolygons } from './polygons.ts';
import { cropAround, renderView, unionBox, type Box, type DrawItem } from './render.ts';
import { findSuspects, SUSPECT_CHECKS } from './suspects.ts';
import { WriteLog } from './write-log.ts';

// ─── Results & errors ───────────────────────────────────

export type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
export interface ToolResult { content: Content[]; isError?: boolean }

/** A refusal or failure the agent can act on: one-line reason + the next step. */
export class ToolError extends Error {
  next: string;
  constructor(message: string, next: string) {
    super(message);
    this.name = 'ToolError';
    this.next = next;
  }
}

const text = (value: string): ToolResult => ({ content: [{ type: 'text', text: value }] });

function apiNext(error: ApiError): string {
  switch (error.code) {
    case 'CONFIG': return 'set the variables listed in mcp/mask-editor/README.md and restart the MCP server';
    case 'NETWORK': return 'start the app or fix MASK_EDITOR_URL, then retry';
    case 'UNAUTHORIZED': return 'check MASK_EDITOR_USERNAME / MASK_EDITOR_PASSWORD and restart the MCP server';
    case 'FORBIDDEN': return 'this account is not assigned to the image\'s group: use another file (mask_list_files) or ask an admin';
    case 'FILE_NOT_FOUND': return 'check the file id with mask_list_files';
    case 'INVALID_ANNOTATION': return 'the stored prelabel/annotation is invalid: open the image in the editor';
    case 'PAYLOAD_TOO_LARGE': return 'the request is too large for the server: split the change into smaller plans';
    default: return 'retry once; if it fails again, report the error to the user';
  }
}

export function errorResult(error: unknown): ToolResult {
  let message: string;
  let next: string;
  if (error instanceof ToolError) {
    message = error.message;
    next = error.next;
  } else if (error instanceof ApiError) {
    message = `${error.code}${error.status ? ` (HTTP ${error.status})` : ''}: ${error.message}`;
    next = apiNext(error);
  } else if (error instanceof EditError) {
    message = error.message;
    next = 'fix that edit and call mask_plan_edits again; nothing was planned';
  } else {
    message = `internal error: ${(error as Error)?.message ?? String(error)}`;
    next = 'report this to the user';
  }
  return { isError: true, content: [{ type: 'text', text: `Error: ${message}\nNext: ${next}` }] };
}

// ─── Schemas ────────────────────────────────────────────

const point = z.array(z.number().finite()).length(2).describe('[x, y] in image pixels (origin top-left)');
const ring = z.array(point).min(3).max(20000);
const polygonRef = z.string().min(1).max(200).describe('full polygon id or a unique prefix of at least 6 characters');
const fileId = z.string().min(1).max(200).describe('file id (dataset file id from mask_list_files)');
const labelText = z.string().min(1).max(20).describe('r<n> (ridge / vết gợn) or w<n> (wart / u vấu), n ≥ 1');

const editSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('create'),
    nodes: ring.describe('outer ring [[x, y], …], at least 3 points, not closed'),
    holes: z.array(ring).max(100).optional(),
    label: labelText.optional(),
    kind: z.enum(['ridge', 'wart']).optional().describe('used for the default label (next free r<n> / w<n>) when label is omitted'),
  }).strict(),
  z.object({ op: z.literal('replace'), id: polygonRef, nodes: ring, holes: z.array(ring).max(100).optional() }).strict(),
  z.object({ op: z.literal('add_region'), id: polygonRef, nodes: ring.describe('region ring to union into the polygon') }).strict(),
  z.object({ op: z.literal('subtract_region'), id: polygonRef, nodes: ring.describe('region ring to cut out of the polygon') }).strict(),
  z.object({ op: z.literal('merge'), ids: z.array(polygonRef).min(2).max(50), label: labelText.optional() }).strict(),
  z.object({ op: z.literal('relabel'), id: polygonRef, label: labelText }).strict(),
  z.object({ op: z.literal('remove_hole'), id: polygonRef, hole_index: z.number().int().min(0) }).strict(),
  z.object({ op: z.literal('delete'), id: polygonRef }).strict(),
]);

export const schemas = {
  mask_list_projects: z.object({}).strict(),
  mask_list_files: z.object({
    project_id: z.string().min(1).max(200),
    annotation_state: z.string().regex(/^(UNSTARTED|DRAFT|REVIEW|DONE)(,(UNSTARTED|DRAFT|REVIEW|DONE))*$/)
      .optional().describe('UNSTARTED, DRAFT, REVIEW or DONE; several separated by commas'),
    lock_state: z.enum(['AVAILABLE', 'LOCKED']).optional(),
    group_id: z.string().min(1).max(200).optional().describe('group id, or "ungrouped"'),
    search: z.string().min(1).max(200).optional().describe('substring of the external key (image name)'),
    page: z.number().int().min(1).optional(),
    page_size: z.number().int().min(1).max(100).optional(),
  }).strict(),
  mask_file_info: z.object({ file_id: fileId }).strict(),
  mask_view: z.object({
    file_id: fileId,
    polygon_ids: z.array(polygonRef).min(1).max(200).optional().describe('draw only these polygons (default: all)'),
    crop_polygon_id: polygonRef.optional().describe('crop around this polygon\'s bbox + pad'),
    crop_box: z.array(z.number().finite()).length(4).optional().describe('[x0, y0, x1, y1] in image pixels'),
    pad: z.number().min(0).max(2000).optional(),
    max_side: z.number().int().min(128).max(2048).optional(),
    style: z.enum(['fill', 'outline']).optional(),
    show_labels: z.boolean().optional(),
  }).strict(),
  mask_get_polygons: z.object({
    file_id: fileId,
    polygon_ids: z.array(polygonRef).min(1).max(20),
    max_vertices: z.number().int().min(3).max(20000).optional(),
  }).strict(),
  mask_find_suspects: z.object({
    file_id: fileId,
    checks: z.array(z.enum(SUSPECT_CHECKS)).min(1).optional(),
    min_area: z.number().min(0).optional(),
  }).strict(),
  mask_plan_edits: z.object({
    file_id: fileId,
    edits: z.array(editSchema).min(1).max(100),
    preview_image: z.boolean().optional(),
  }).strict(),
  mask_undo: z.object({ write_id: z.string().min(1).max(100) }).strict(),
  mask_write_log: z.object({
    file_id: fileId.optional(),
    limit: z.number().int().min(1).max(200).optional(),
  }).strict(),
  mask_apply_plan: z.object({ plan_id: z.string().min(1).max(100) }).strict(),
};

export type ToolName = keyof typeof schemas;
type Args<N extends ToolName> = z.infer<typeof schemas[N]>;

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
const PLAN = { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true } as const;
const WRITE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true } as const;

export const TOOL_INFO: Record<ToolName, { title: string; description: string; annotations: Record<string, boolean> }> = {
  mask_list_projects: {
    title: 'List projects',
    description: 'Read-only. Lists the projects this account can see (id, name).',
    annotations: READ,
  },
  mask_list_files: {
    title: 'List files',
    description: 'Read-only. Lists images of a project with state, revision, group, lock and last labeler. '
      + 'Filters: annotation_state, lock_state, group_id, search (external key), page / page_size (≤ 100).',
    annotations: READ,
  },
  mask_file_info: {
    title: 'File info',
    description: 'Read-only. CALL THIS FIRST for a file: size, state, revision, lock, polygon source (saved / prelabel / '
      + 'raster / none), whether it is editable, wart point count and the polygon table (id, label, kind, area px², '
      + 'bbox [x1,y1,x2,y2], vertices, holes, meta.source).',
    annotations: READ,
  },
  mask_view: {
    title: 'View masks',
    description: 'Read-only. Renders the original image with polygons drawn on top (JPEG) plus the crop/scale needed to '
      + 'map image pixels back: original x = crop[0] + image_x / scale. Crop with crop_polygon_id or crop_box; '
      + 'polygon_ids limits what is drawn. Labels are drawn as "r1 #3" where #3 is the row in the returned table.',
    annotations: READ,
  },
  mask_get_polygons: {
    title: 'Get polygon coordinates',
    description: 'Read-only. Exact nodes [[x,y],…] and holes of up to 20 polygons. A polygon over max_vertices returns '
      + 'too_many_vertices instead (prefer add_region / subtract_region edits, which do not need the full ring).',
    annotations: READ,
  },
  mask_find_suspects: {
    title: 'Find suspect polygons',
    description: 'Read-only. Geometry/label checks over the annotation only (invalid_ring, self_intersection, tiny, '
      + 'out_of_bounds, duplicate, overlap, bad_label, kind_mismatch, hole_outside), worst first, at most 200 rows. '
      + 'View each one with mask_view before changing it.',
    annotations: READ,
  },
  mask_plan_edits: {
    title: 'Plan polygon edits',
    description: 'Does NOT write. Applies edits in order to an in-memory copy of the current polygons and returns a '
      + 'plan_id (valid 10 minutes, single use), warnings and a before/after table. Ops: create, replace, add_region, '
      + 'subtract_region (several pieces: the largest keeps id/label, others get new labels), merge, relabel, '
      + 'remove_hole, delete. Any invalid edit rejects the whole plan. preview_image adds a JPEG of the change.',
    annotations: PLAN,
  },
  mask_undo: {
    title: 'Plan an undo',
    description: 'Does NOT write. Plans the reversal of one earlier write from mask_write_log (its after-polygons back to '
      + 'its before-polygons). Refused when the file changed since that write. Apply the returned plan_id with mask_apply_plan.',
    annotations: PLAN,
  },
  mask_write_log: {
    title: 'Write log',
    description: 'Read-only. Writes made by this MCP server (newest first): write_id, time, file, revisions, summary, undone_by.',
    annotations: READ,
  },
  mask_apply_plan: {
    title: 'Apply plan (WRITES)',
    description: 'WRITES one new revision of the annotation from a plan. Refuses if the file is open by anyone (also this '
      + 'account in another session), changed since the plan, or the URL is remote without MASK_EDITOR_ALLOW_REMOTE_WRITES=1. '
      + 'Takes the edit lock, saves, always releases the lock. REVIEW/DONE images become DRAFT. Never takes over a lock.',
    annotations: WRITE,
  },
};

// ─── Shared helpers ─────────────────────────────────────

export interface ToolDeps {
  config: Config;
  api: ApiClient;
  plans: PlanStore;
  log: WriteLog;
  now?: () => Date;
}

class ImageCache {
  private items = new Map<string, Buffer>();
  private max: number;
  constructor(max = 6) { this.max = max; }
  get(key: string) {
    const value = this.items.get(key);
    if (value) { this.items.delete(key); this.items.set(key, value); }
    return value;
  }
  set(key: string, value: Buffer) {
    this.items.set(key, value);
    while (this.items.size > this.max) this.items.delete(this.items.keys().next().value!);
  }
}

const fileState = (boot: EditorBootstrap): AnnotationState => boot.annotation?.status ?? 'UNSTARTED';
const fileRevision = (boot: EditorBootstrap): number => boot.annotation?.revision ?? 0;

function resolveIds(polygons: AnnotationPolygon[], refs: string[]): AnnotationPolygon[] {
  const result: AnnotationPolygon[] = [];
  for (const ref of refs) {
    let polygon: AnnotationPolygon;
    try {
      polygon = resolvePolygonId(polygons, ref);
    } catch (error) {
      throw new ToolError((error as Error).message, 'use ids from mask_file_info');
    }
    if (!result.includes(polygon)) result.push(polygon);
  }
  return result;
}

function pad(value: string, width: number) {
  return value.length >= width ? value : value + ' '.repeat(width - value.length);
}

function table(header: string[], rows: string[][]): string {
  const widths = header.map((title, column) => Math.min(40, Math.max(title.length, ...rows.map((row) => row[column]?.length ?? 0))));
  const line = (cells: string[]) => cells.map((cell, column) => (column === cells.length - 1 ? cell : pad(cell, widths[column]))).join(' | ');
  return [line(header), ...rows.map(line)].join('\n');
}

function arrow(before: string | number | null, after: string | number | null): string {
  const show = (value: string | number | null) => (value === null ? '—' : typeof value === 'number' ? String(round1(value)) : value);
  return before === after ? show(after) : `${show(before)}→${show(after)}`;
}

function changeTable(rows: ChangeRow[]): string {
  return table(['op', 'id', 'label', 'area px²', 'vertices', 'bbox', 'notes'], rows.map((row) => [
    row.op, row.id, arrow(row.labelBefore, row.labelAfter), arrow(row.areaBefore, row.areaAfter),
    arrow(row.verticesBefore, row.verticesAfter), fmtBox(row.bbox), row.notes.join('; '),
  ]));
}

/** Warnings every plan carries: state change (D2), preserved wart points, current lock, polygon source. */
function stateWarnings(boot: EditorBootstrap, current: CurrentPolygons): string[] {
  const warnings: string[] = [];
  const state = fileState(boot);
  if (state === 'REVIEW' || state === 'DONE') {
    warnings.push(`status ${state} → DRAFT: saving sends the image back to "Đang sửa"; it must be submitted and reviewed again`);
  }
  const wart = boot.annotation?.segmentation.wartPoints;
  if (wart?.points?.length) warnings.push(`${wart.points.length} wart point(s) present: preserved unchanged`);
  const legacy = boot.annotation?.breakpoints;
  if (legacy?.points?.length) warnings.push(`${legacy.points.length} legacy breakpoint(s) present: preserved unchanged`);
  if (boot.lockedBy || boot.lockedBySelf) {
    warnings.push(boot.lockedBySelf
      ? 'the file is open right now by THIS account in another session (browser tab or another agent): apply will refuse until it is closed'
      : `the file is open right now by ${boot.lockedBy}: apply will refuse until it is closed`);
  }
  if (current.source === 'prelabel') warnings.push('first save of this image: the prelabel becomes a saved annotation (UNSTARTED → DRAFT)');
  if (current.source === 'none') {
    warnings.push('the image has no polygons yet: until polygons are saved the editor shows the prediction raster; after this write it shows only these polygons');
  }
  return warnings;
}

export function buildSaveBody(boot: EditorBootstrap, baseRevision: number, polygons: AnnotationPolygon[]): SaveDraftRequest {
  const annotation = boot.annotation;
  const wart = annotation?.segmentation.wartPoints;
  return {
    baseRevision,
    segmentation: {
      humanAction: 'MODIFIED',
      // Omitted when absent (or not valid for the app): the server then keeps the stored value (normalizeSegmentation).
      ...(wart !== undefined && validWartPoints(wart) ? { wartPoints: wart } : {}),
      maskOperations: [{ type: 'POLYGON_SET', polygons }],
    },
    breakpoints: annotation?.breakpoints ?? { state: 'NOT_ANNOTATED', points: [] },
  };
}

function lockText(item: FileListItem | undefined, boot: EditorBootstrap): string {
  const until = item?.lock.state === 'LOCKED' ? ` until ${item.lock.expiresAt}` : '';
  if (boot.lockedBySelf) return `locked by THIS account in another session (browser tab or another agent)${until}`;
  if (boot.lockedBy) return `locked by ${boot.lockedBy}${until}`;
  return 'free';
}

// ─── Tools ──────────────────────────────────────────────

export function createTools(deps: ToolDeps) {
  const { api, config, plans, log } = deps;
  const now = deps.now ?? (() => new Date());
  const images = new ImageCache();

  async function findListItem(boot: EditorBootstrap): Promise<FileListItem | undefined> {
    try {
      const list = await api.listFiles(boot.file.projectId, { search: boot.file.externalKey, pageSize: 100 });
      return list.items.find((item) => item.id === boot.file.id);
    } catch {
      return undefined;
    }
  }

  async function image(boot: EditorBootstrap): Promise<Buffer> {
    const key = `${boot.file.id}|${boot.assets.imageUrl}`;
    const cached = images.get(key);
    if (cached) return cached;
    const bytes = await api.getImage(boot.file.id, boot.assets.imageUrl);
    images.set(key, bytes);
    return bytes;
  }

  function planText(plan: Plan, change: Pick<PlanComputation, 'rows' | 'warnings'>, boot: EditorBootstrap, title: string): string {
    const lines = [
      `${title} — nothing was written.`,
      `plan_id: ${plan.planId} (single use, expires ${new Date(plan.expiresAt).toISOString()})`,
      `file: ${plan.fileId} (${plan.externalKey}) · base revision ${plan.baseRevision} · state ${plan.baseState} → DRAFT after apply`,
      `summary: ${plan.summary}`,
      `polygons: ${plan.before.length} → ${plan.after.length}`,
    ];
    const warnings = [...stateWarnings(boot, currentPolygons(boot)), ...change.warnings];
    if (warnings.length) lines.push('warnings:', ...warnings.map((warning) => `- ${warning}`));
    lines.push('', changeTable(change.rows), '',
      `Next: check the table (and mask_view / preview), then mask_apply_plan {"plan_id":"${plan.planId}"} — it WRITES one revision.`);
    return lines.join('\n');
  }

  async function previewImage(boot: EditorBootstrap, change: PlanComputation): Promise<Content[]> {
    const beforeById = new Map(change.before.map((polygon) => [polygon.id, polygon]));
    const changedAfter = change.after.filter((polygon) => change.changedIds.includes(polygon.id));
    const touchedBefore = [...change.changedIds, ...change.removedIds]
      .map((id) => beforeById.get(id))
      .filter((polygon): polygon is AnnotationPolygon => Boolean(polygon));
    const box = unionBox([...changedAfter, ...touchedBefore]);
    if (!box) return [];
    const size = { width: boot.file.width, height: boot.file.height };
    const items: DrawItem[] = [
      ...change.after.map((polygon) => ({ polygon })),
      ...touchedBefore.map((polygon) => ({ polygon, dashed: true })),
    ];
    const result = await renderView({
      image: await image(boot), size, crop: cropAround(box, 40, size), maxSide: 1024, style: 'fill', showLabels: true, items,
    });
    return [
      { type: 'image', data: result.jpeg.toString('base64'), mimeType: 'image/jpeg' },
      { type: 'text', text: `preview: after-state filled, before-state of changed/removed polygons dashed white · crop ${fmtBox(result.crop)} · scale ${result.scale}${result.notes.length ? ` · ${result.notes.join('; ')}` : ''}` },
    ];
  }

  return {
    async mask_list_projects(_args: Args<'mask_list_projects'>): Promise<ToolResult> {
      const projects = await api.listProjects();
      if (!projects.length) return text('No projects visible to this account.');
      return text(`${projects.length} project(s):\n${table(['project_id', 'name'], projects.map((project) => [project.id, project.name]))}`);
    },

    async mask_list_files(args: Args<'mask_list_files'>): Promise<ToolResult> {
      const result = await api.listFiles(args.project_id, {
        annotationState: args.annotation_state, lockState: args.lock_state, groupId: args.group_id,
        search: args.search, page: args.page ?? 1, pageSize: args.page_size ?? 50,
      });
      const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
      const rows = result.items.map((item) => [
        item.id, item.externalKey, item.annotationState, String(item.latestRevision), item.group ? `${item.group.name} (${item.group.id})` : '-',
        item.lock.state === 'LOCKED' ? `${item.lock.displayName} until ${item.lock.expiresAt}` : 'free',
        item.labeledBy?.displayName ?? '-',
      ]);
      return text([
        `page ${result.page}/${pages} · ${result.items.length} of ${result.total} file(s)`,
        table(['file_id', 'external_key', 'state', 'rev', 'group', 'lock', 'labeled_by'], rows),
      ].join('\n'));
    },

    async mask_file_info(args: Args<'mask_file_info'>): Promise<ToolResult> {
      const boot = await api.getEditor(args.file_id);
      const current = currentPolygons(boot);
      const item = await findListItem(boot);
      const annotation = boot.annotation;
      const locked = Boolean(boot.lockedBy || boot.lockedBySelf);
      const editableReasons = [
        ...(current.editable ? [] : [current.reason!]),
        ...(locked ? ['the file is open in another session: plans are possible but apply refuses until it is closed'] : []),
      ];
      const stats = current.polygons.map((polygon) => polygonStats(polygon));
      const lines = [
        `file ${boot.file.id} · ${boot.file.externalKey} · project ${boot.file.projectId}${item?.group ? ` · group ${item.group.name} (${item.group.id})` : ''}`,
        `image: ${boot.file.width} × ${boot.file.height} px (polygon coordinates are image pixels, origin top-left)`,
        `state: ${item?.annotationState ?? fileState(boot)} · revision ${fileRevision(boot)}`
          + (annotation ? ` · last edited by ${item?.labeledBy?.displayName ?? annotation.lastEditedBy} at ${annotation.updatedAt}` : ' · no saved annotation'),
        `lock: ${lockText(item, boot)}`,
        `polygon source: ${current.source} (${current.polygons.length} polygon(s))`,
        `editable: ${editableReasons.length ? `no — ${editableReasons.join('; ')}` : 'yes'}`,
        `wart points: ${annotation?.segmentation.wartPoints?.points?.length ?? 0} (${annotation?.segmentation.wartPoints?.state ?? 'NOT_ANNOTATED'}; preserved by every write)`,
      ];
      if (current.source === 'none') lines.push('note: no polygons yet; the editor shows the prediction raster for this image until polygons are saved');
      if (stats.length) {
        lines.push('', table(['id', 'label', 'kind', 'area px²', 'bbox', 'vertices', 'holes', 'source'], stats.map((row) => [
          row.id, row.label, row.kind, String(round1(row.area)), fmtBox(row.bbox), String(row.vertices), String(row.holes),
          row.locked ? `${row.source} (locked)` : row.source,
        ])));
      }
      return text(lines.join('\n'));
    },

    async mask_view(args: Args<'mask_view'>): Promise<ToolResult> {
      const boot = await api.getEditor(args.file_id);
      const current = currentPolygons(boot);
      const size = { width: boot.file.width, height: boot.file.height };
      const padding = args.pad ?? 40;
      const selected = args.polygon_ids ? resolveIds(current.polygons, args.polygon_ids) : current.polygons;
      let crop: Box = [0, 0, size.width, size.height];
      if (args.crop_box) {
        const [x0, y0, x1, y1] = args.crop_box;
        if (!(x1 > x0 && y1 > y0)) throw new ToolError('crop_box must be [x0, y0, x1, y1] with x1 > x0 and y1 > y0', 'fix crop_box');
        crop = [x0, y0, x1, y1];
      } else if (args.crop_polygon_id) {
        const [polygon] = resolveIds(current.polygons, [args.crop_polygon_id]);
        crop = cropAround(unionBox([polygon])!, padding, size);
      } else if (args.polygon_ids) {
        crop = cropAround(unionBox(selected)!, padding, size);
      }
      const result = await renderView({
        image: await image(boot), size, crop, maxSide: args.max_side ?? 1024, style: args.style ?? 'fill',
        showLabels: args.show_labels ?? true,
        items: selected.map((polygon, index) => ({ polygon, tag: `#${index + 1}` })),
      });
      const rows = result.drawn.slice(0, 200).map((item) => {
        const stats = polygonStats(item.polygon);
        return [item.tag ?? '', item.polygon.id, item.polygon.label, String(round1(stats.area)), fmtBox(stats.bbox)];
      });
      const lines = [
        `crop ${fmtBox(result.crop)} · scale ${result.scale} · output ${result.width}×${result.height} · style ${args.style ?? 'fill'}`,
        `map back: original x = ${result.crop[0]} + image_x / ${result.scale}; original y = ${result.crop[1]} + image_y / ${result.scale}`,
        `polygon source: ${current.source} · drawn ${result.drawn.length} of ${selected.length} selected polygon(s)`,
        ...result.notes.map((note) => `note: ${note}`),
        ...(current.source === 'raster' ? [`note: ${current.reason}`] : []),
      ];
      if (rows.length) lines.push('', table(['tag', 'id', 'label', 'area px²', 'bbox'], rows));
      if (result.drawn.length > 200) lines.push(`… ${result.drawn.length - 200} more drawn polygon(s) not listed`);
      return {
        content: [
          { type: 'image', data: result.jpeg.toString('base64'), mimeType: 'image/jpeg' },
          { type: 'text', text: lines.join('\n') },
        ],
      };
    },

    async mask_get_polygons(args: Args<'mask_get_polygons'>): Promise<ToolResult> {
      const boot = await api.getEditor(args.file_id);
      const current = currentPolygons(boot);
      const limit = args.max_vertices ?? 4000;
      const polygons = resolveIds(current.polygons, args.polygon_ids).map((polygon) => {
        const vertices = polygonStats(polygon).vertices;
        const base = { id: polygon.id, label: polygon.label, meta: polygon.meta ?? {}, vertices };
        if (vertices > limit) return { ...base, too_many_vertices: vertices };
        return {
          ...base,
          nodes: polygon.nodes.map((node) => [node.x, node.y]),
          holes: (polygon.holes ?? []).map((hole) => hole.map((node) => [node.x, node.y])),
        };
      });
      const body = JSON.stringify({ file_id: boot.file.id, revision: fileRevision(boot), source: current.source, polygons });
      const tooMany = polygons.some((polygon) => 'too_many_vertices' in polygon);
      return text(tooMany
        ? `${body}\nnote: polygons with too_many_vertices are not listed; raise max_vertices (≤ 20000) or edit them with add_region / subtract_region`
        : body);
    },

    async mask_find_suspects(args: Args<'mask_find_suspects'>): Promise<ToolResult> {
      const boot = await api.getEditor(args.file_id);
      const current = currentPolygons(boot);
      if (current.source === 'raster') throw new ToolError(`no polygons to check: ${current.reason}`, 'open the image in the editor first');
      const result = findSuspects(current.polygons, { width: boot.file.width, height: boot.file.height },
        { checks: args.checks, minArea: args.min_area });
      const header = `${result.total} suspect row(s) over ${current.polygons.length} polygon(s)`
        + `${result.truncated ? ` (showing the worst ${result.rows.length})` : ''} — annotations only: view each one with mask_view before changing it.`;
      if (!result.rows.length) return text(header);
      return text(`${header}\n${table(['sev', 'check', 'id(s)', 'label(s)', 'detail'], result.rows.map((row) => [
        String(row.severity), row.check, row.ids.join(' + '), row.labels.join(' + '), row.detail,
      ]))}`);
    },

    async mask_plan_edits(args: Args<'mask_plan_edits'>): Promise<ToolResult> {
      const boot = await api.getEditor(args.file_id);
      const current = currentPolygons(boot);
      if (!current.editable) throw new ToolError(`cannot plan edits: ${current.reason}`, 'open the image in the editor and save it there once');
      const change = applyEdits(current.polygons, args.edits as EditOp[], { width: boot.file.width, height: boot.file.height });
      const plan = plans.add({
        fileId: boot.file.id, externalKey: boot.file.externalKey, baseUrl: config.baseUrl,
        baseRevision: fileRevision(boot), baseState: fileState(boot),
        before: current.polygons, after: change.after, summary: change.summary, ops: args.edits,
      });
      const content: Content[] = [{ type: 'text', text: planText(plan, change, boot, 'PLAN') }];
      if (args.preview_image) content.push(...await previewImage(boot, change));
      return { content };
    },

    async mask_undo(args: Args<'mask_undo'>): Promise<ToolResult> {
      const found = log.find(args.write_id);
      if (!found) throw new ToolError(`write ${args.write_id} is not in the write log`, 'list writes with mask_write_log');
      const { entry, undoneBy } = found;
      if (undoneBy) throw new ToolError(`write ${args.write_id} was already undone by write ${undoneBy}`, 'nothing to do');
      if (entry.base_url !== config.baseUrl) {
        throw new ToolError(`write ${args.write_id} was made against ${hostOf(entry.base_url)}, not ${hostOf(config.baseUrl)}`, 'run the MCP server against the same app URL');
      }
      const boot = await api.getEditor(entry.file_id);
      const current = currentPolygons(boot);
      if (fileRevision(boot) !== entry.revision_after) {
        throw new ToolError(`the file changed since write ${args.write_id}: revision is ${fileRevision(boot)}, that write produced ${entry.revision_after}; undo refused`,
          'inspect the file (mask_file_info / mask_view) and plan a manual fix with mask_plan_edits');
      }
      if (current.source === 'raster' || JSON.stringify(current.polygons) !== JSON.stringify(entry.polygons_after)) {
        throw new ToolError(`the polygons of the file differ from the result of write ${args.write_id}; undo refused`,
          'inspect the file and plan a manual fix with mask_plan_edits');
      }
      const change = describeChange(current.polygons, entry.polygons_before);
      if (!change.rows.length) throw new ToolError('that write changed nothing; there is nothing to undo', 'nothing to do');
      if (entry.state_before === 'UNSTARTED') {
        change.warnings.unshift('the image had no saved annotation before that write: undo saves the old prelabel polygons as a new revision (state DRAFT, not UNSTARTED)');
      }
      const plan = plans.add({
        fileId: entry.file_id, externalKey: entry.external_key, baseUrl: config.baseUrl,
        baseRevision: fileRevision(boot), baseState: fileState(boot),
        before: current.polygons, after: change.after,
        summary: `undo of write ${entry.write_id} (${entry.summary}) (${change.counts})`,
        ops: [{ op: 'undo', write_id: entry.write_id }], undoOf: entry.write_id,
      });
      return text(planText(plan, change, boot, 'UNDO PLAN'));
    },

    async mask_write_log(args: Args<'mask_write_log'>): Promise<ToolResult> {
      const entries = log.list({ fileId: args.file_id, limit: args.limit ?? 20 });
      if (!entries.length) return text(`No writes logged${args.file_id ? ` for file ${args.file_id}` : ''} (log: ${log.file}).`);
      return text(table(['write_id', 'time', 'file', 'revision', 'summary', 'undone_by'], entries.map((entry) => [
        entry.write_id, entry.time, `${entry.file_id} (${entry.external_key})`, `${entry.revision_before}→${entry.revision_after}`,
        entry.undo_of ? `[undo of ${entry.undo_of}] ${entry.summary}` : entry.summary, entry.undone_by ?? '-',
      ])));
    },

    async mask_apply_plan(args: Args<'mask_apply_plan'>): Promise<ToolResult> {
      const taken = plans.take(args.plan_id);
      if ('error' in taken) throw new ToolError(taken.error, 'call mask_plan_edits (or mask_undo) again');
      const plan = taken.plan;
      if (plan.baseUrl !== config.baseUrl) throw new ToolError('the plan was made against another app URL', 'plan again');
      const blocked = remoteWriteBlockReason(config);
      if (blocked) {
        throw new ToolError(blocked, 'use a localhost app, or ask the user to set MASK_EDITOR_ALLOW_REMOTE_WRITES=1 and restart the MCP server; then plan again');
      }

      const fresh = await api.getEditor(plan.fileId);
      if (fresh.lockedBy || fresh.lockedBySelf) {
        const item = await findListItem(fresh);
        throw new ToolError(`refused: the file is ${lockText(item, fresh)}; the MCP never takes over a lock. Nothing was written`,
          'wait until the file is closed (mask_file_info shows lock: free), then plan again');
      }
      const current = currentPolygons(fresh);
      if (fileRevision(fresh) !== plan.baseRevision || current.source === 'raster'
        || JSON.stringify(current.polygons) !== JSON.stringify(plan.before)) {
        throw new ToolError(`refused: the file changed since the plan (revision ${fileRevision(fresh)}, plan base ${plan.baseRevision}). Nothing was written`,
          'look at the file again and plan again');
      }

      let lock: LockAcquireResponse;
      try {
        lock = await api.acquireLock(plan.fileId);
      } catch (error) {
        if (error instanceof ApiError && error.code === 'FILE_LOCKED') {
          const by = (error.body.lockedBy as { displayName?: string } | undefined)?.displayName ?? 'another account';
          throw new ToolError(`refused: the file was opened by ${by} (until ${String(error.body.expiresAt ?? '?')}) just now. Nothing was written`,
            'wait until it is closed, then plan again');
        }
        throw error;
      }

      let failure: ToolError | null = null;
      let saved: { revision: number; savedAt: string } | null = null;
      let releaseProblem = '';
      try {
        if (lock.takenOver) {
          failure = new ToolError('refused: another session of this same account opened the file between the check and the lock. '
            + 'The lock request took it over and the MCP released it at once; that session lost its edit lock (its editor reports it). Nothing was written',
          'tell the user; plan again once nobody has the file open');
        } else if (lock.baseRevision !== plan.baseRevision) {
          failure = new ToolError(`refused: the server revision is ${lock.baseRevision}, the plan base is ${plan.baseRevision}. Nothing was written`,
            'plan again');
        } else {
          saved = await api.saveAnnotation(plan.fileId, lock.lockToken, buildSaveBody(fresh, plan.baseRevision, plan.after));
        }
      } catch (error) {
        if (error instanceof ApiError && error.code === 'LOCK_LOST') {
          failure = new ToolError('the edit lock was lost before the save landed (expired or taken by another session). Nothing was written', 'plan again');
        } else if (error instanceof ApiError && error.code === 'REVISION_CONFLICT') {
          failure = new ToolError(`revision conflict: the server is at revision ${String(error.body.serverRevision ?? '?')}, the plan base was ${plan.baseRevision}. Nothing was written`,
            'look at the file again and plan again');
        } else if (error instanceof ApiError && error.code === 'INVALID_ANNOTATION') {
          failure = new ToolError(`the app rejected the annotation: ${error.message}. Nothing was written`, 'report this to the user');
        } else if (error instanceof ApiError) {
          failure = new ToolError(`save failed: ${error.code} (HTTP ${error.status}) ${error.message}. The save may not have happened`,
            'check with mask_file_info (revision) before planning again');
        } else {
          failure = new ToolError(`save failed: ${(error as Error).message}. The save may not have happened`, 'check with mask_file_info before planning again');
        }
      } finally {
        try {
          await api.releaseLock(plan.fileId, lock.lockToken);
        } catch (error) {
          releaseProblem = `lock release failed (${error instanceof ApiError ? error.code : (error as Error).message}); the lock expires by itself within about 5 minutes`;
        }
      }
      if (failure) {
        if (releaseProblem) failure.message += `. Also: ${releaseProblem}`;
        throw failure;
      }

      const writeId = log.newId();
      let logProblem = '';
      try {
        log.append({
          write_id: writeId,
          time: now().toISOString(),
          base_url: config.baseUrl,
          user: api.user ? { id: api.user.id, displayName: api.user.displayName } : { id: '', displayName: config.username },
          file_id: plan.fileId,
          external_key: plan.externalKey,
          revision_before: plan.baseRevision,
          revision_after: saved!.revision,
          state_before: plan.baseState,
          state_after: 'DRAFT',
          polygons_before: plan.before,
          polygons_after: plan.after,
          summary: plan.summary,
          ops: plan.ops,
          ...(plan.undoOf ? { undo_of: plan.undoOf } : {}),
        });
      } catch (error) {
        logProblem = `the write log could not be written (${(error as Error).message}): this write cannot be undone with mask_undo`;
      }
      const lines = [
        `WROTE revision ${saved!.revision} (was ${plan.baseRevision}) for file ${plan.fileId} (${plan.externalKey}) at ${saved!.savedAt}.`,
        `write_id: ${writeId}`,
        `state: DRAFT (was ${plan.baseState}) · ${plan.after.length} polygon(s) · ${plan.summary}`,
        releaseProblem ? `WARNING: ${releaseProblem}` : 'edit lock released.',
        ...(logProblem ? [`WARNING: ${logProblem}`] : []),
        'Someone with the file open in a browser must reopen it to see the change.',
        `Undo: mask_undo {"write_id":"${writeId}"} then mask_apply_plan.`,
      ];
      return text(lines.join('\n'));
    },
  } satisfies Record<ToolName, (args: never) => Promise<ToolResult>>;
}

export type Tools = ReturnType<typeof createTools>;
