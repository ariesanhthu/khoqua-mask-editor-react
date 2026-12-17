'use client';

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import type {
  AnnotationPolygon,
  BreakpointAnnotation,
  BreakpointPoint,
  BrushOperation,
  HumanAction,
  MaskOperation,
  PolygonNode,
  VectorCache,
} from '@/types';
import { photoLevelFor, photoPyramidSizes, renderPixelRatio, zoomViewAt } from '@/lib/canvas-view';
import { forEachPolygonSpan, normalizeMaskRgba, polygonPixelRect, simplifyRing, smoothPolygon } from '@/lib/mask-pixels';
import { overlayColor, type OverlayColorMode } from '@/lib/review-colors';
import { nextLabel, semanticForLabelKind, type PolygonLabelKind } from '@/lib/polygon-labels';
import { clipPolygonDifference, clonePolygons, computeSmoothNodeDisplacements, createCirclePolygon, createRectanglePolygon, drawSmoothClosedPath, explainAutoAnchorPath, findEnclosedPocketAtPoint, getSmoothSegmentControlPoints, insertNodeAtEdge, mergePolygonsIntoSingle, nearestMagnetVertex, pointInMask, polygonRings, resolvePolygonCut, type AutoAnchorResult } from '@/lib/polygon-geometry';
import { applyAnchor, findAnchorTarget, type AnchorTarget, type CompletionFailure } from '@/lib/mask-anchor';
import type { CutSegment } from '@/lib/mask-cut';
import { planNodeAnchorDrag, type NodeAnchorPlan } from '@/lib/node-anchor';
import { applyPolygonPaint, type PaintMode } from '@/lib/polygon-paint';
import { isClosingHover, pointReachesBoundary, subtractStartPoint } from '@/lib/paint-subtract';
import { PolygonDraft } from '@/lib/polygon-draft';
import { unpackPolygons } from '@/lib/polygon-pack';
import { polygonBounds, preserveVectorIdentity, type PolygonBounds } from '@/lib/vector-identity';
import type { MaskWorkerRequest, MaskWorkerResponse } from '@/lib/brush-worker';

export type EditorTool = 'polygon' | 'rectangle' | 'circle' | 'anchor' | 'select' | 'cut' | 'brush' | 'point' | 'pan';

export interface EditorCanvasSnapshot {
  humanAction: HumanAction;
  breakpoints: BreakpointAnnotation;
  maskOperations: MaskOperation[];
  polygons: AnnotationPolygon[];
}

export interface EditorHistoryState {
  local: boolean;
  canUndo: boolean;
  canRedo: boolean;
}

/**
 * Trạng thái bản nháp Paint (−) cho ô hướng dẫn ở sidebar (người dùng xác nhận 2026-11-28, D7). Chỉ phát khi giá trị
 * đổi (không phát theo từng pointer-move). `active` = đang ở Paint (−).
 */
export interface PaintDraftInfo {
  active: boolean;
  points: number;
  /** Điểm đầu đã nằm trên biên (luôn đúng khi có điểm: điểm đầu bắt buộc trên biên, D5). */
  startOnBoundary: boolean;
  /** Điểm cuối đã tới biên (sát biên hoặc ra ngoài mask) nên đường sẽ tách được. */
  endOnBoundary: boolean;
  /** Con trỏ đang ở điểm đầu của bản nháp ≥ 3 điểm: nhấp đúp sẽ khép và trừ. */
  closingHover: boolean;
  /** Cú nhấp gần nhất để đặt điểm đầu bị từ chối vì xa biên. */
  startRejected: boolean;
}

export interface EditorCanvasHandle {
  exportMask(): Promise<Blob>;
  flushPendingEdits(): Promise<void>;
  resetToPrediction(): void;
  acceptPrediction(): void;
  undo(): void;
  redo(): void;
  deleteSelectedPoint(): void;
  deleteSelection(): void;
  selectAllPolygons(): void;
  clearAllPolygons(): void;
  confirmNoBreakpoint(): void;
  /** Paint (−): `closed: true` = khép kín và trừ, còn lại = đường mở (cắt). P/Paint (+) bỏ qua tham số. */
  completePolygon(options?: { closed?: boolean }): boolean;
  cancelCurrentPath(): void;
  beginPolygonEdit(): number;
  selectPolygon(polygonId: string): void;
  toggleSelectedPolygonLock(): boolean;
  updateSelectedPolygonLabel(label: string, kind: PolygonLabelKind): boolean;
  groupSelectedPolygons(): boolean;
  smoothSelectedPolygons(): boolean;
  fit(): void;
  zoomBy(factor: number): void;
  /** Đưa tâm khung nhìn tới điểm ảnh (x, y), giữ nguyên zoom — minimap ở sidebar dùng (người dùng xác nhận 2026-11-16). */
  panTo(x: number, y: number): void;
}

/** Khung nhìn hiện tại cho minimap: `x`, `y`, `scale` như View; kích thước viewport theo px CSS. */
export interface CanvasViewInfo {
  x: number;
  y: number;
  scale: number;
  viewportWidth: number;
  viewportHeight: number;
}

interface Props {
  readOnly?: boolean;
  width: number;
  height: number;
  imageUrl: string;
  predictionUrl: string;
  currentMaskUrl?: string;
  localMaskBlob?: Blob;
  initialHumanAction: HumanAction;
  initialBreakpoints: BreakpointAnnotation;
  initialOperations: MaskOperation[];
  tool: EditorTool;
  /** Paint (công cụ `brush`, phím B): polygon vẽ xong được nối (+) vào hoặc trừ (−) khỏi mask (người dùng xác nhận 2026-11-12). */
  paintMode: PaintMode;
  maskOpacity: number;
  showMask: boolean;
  /**
   * Màu lớp phủ (chỉ hiển thị). Mặc định `'label'` = màu theo label như mọi khi; editor không truyền prop này.
   * Trang duyệt dùng `'twoTone'` (Xanh – Đỏ) / `'warmCool'` (Nóng – Lạnh) để tách nhanh r* / w* (2026-11-24).
   */
  colorMode?: OverlayColorMode;
  /** Select (V): node đang kéo dính vào điểm gần nhất của mask khác (người dùng xác nhận 2026-11-05). */
  magnet?: boolean;
  /**
   * Hiển thị ảnh để xem dễ hơn (người dùng xác nhận 2026-11-16) — CHỈ đổi hiển thị, dữ liệu lưu/export giữ nguyên:
   * `brightness` 1 = gốc (CSS filter trên lớp stage, GPU); `edgeStrength` 0..1 = làm rõ biên bằng unsharp mask,
   * tính MỘT LẦN trên ảnh nguồn khi đổi giá trị rồi thay nguồn vẽ, không tính lại theo frame nên không lag.
   */
  brightness?: number;
  edgeStrength?: number;
  onViewChange?(view: CanvasViewInfo): void;
  onChange(snapshot: EditorCanvasSnapshot): void;
  onSelectionChange(polygonIds: string[]): void;
  onHistoryChange?(state: EditorHistoryState): void;
  /** Trạng thái bản nháp Paint (−) cho ô hướng dẫn (2026-11-28); tùy chọn, trang khác không cần truyền. */
  onPaintDraftChange?(info: PaintDraftInfo): void;
  onPolygonComplete?(): void;
  onReady(): void;
  onMessage(message: string): void;
  onZoomChange?(scale: number): void;
}

type View = { scale: number; x: number; y: number };
type ImagePoint = { x: number; y: number };
/** What undo/redo restores. `vectorsCurrent`: the polygons describe the mask exactly (no raster needed). */
type DocumentState = { operations: MaskOperation[]; polygons: AnnotationPolygon[]; vectorsCurrent: boolean };
/** One linear history for every mask edit; each entry restores its polygons exactly. */
type HistoryEntry = { kind: 'polygons'; before: DocumentState; after: DocumentState };
const HISTORY_LIMIT = 100;
// Annotation đã lưu bằng nét brush cũ (trước 2026-11-12) vẫn được đọc: raster của nó được chuyển một lần.
const isBrushOperation = (operation: MaskOperation): operation is BrushOperation => operation.type === 'BRUSH_ADD' || operation.type === 'BRUSH_ERASE';
/** Công cụ chấm điểm polygon: P vẽ mask mới, Paint (brush) vẽ polygon để nối/trừ (người dùng xác nhận 2026-11-12). */
const isDraftTool = (tool: EditorTool) => tool === 'polygon' || tool === 'brush';
/** Gợi ý neo: hiện các đỉnh của polygon có thể neo trong khung nhìn (người dùng yêu cầu 2026-11-12). */
/** Bán kính magnet khi kéo node (px màn hình). 10 px bị người dùng báo "hơi mạnh" nên giảm còn 6 (2026-11-16). */
const MAGNET_RADIUS = 6;
/** Khoảng tối đa giữa hai lần nhấp của một cú nhấp đúp (mặc định của hệ điều hành; web không đọc được thiết lập thật). */
const DOUBLE_CLICK_MS = 500;
const ANCHOR_HINT_RADIUS = 2;
const ANCHOR_HINT_MIN_SCREEN_SIZE = 24;
const COMPLETION_FAILURE_MESSAGES: Record<CompletionFailure, string> = {
  NO_TARGET: 'Không tự hoàn thiện được: con trỏ phải ở trong hoặc sát biên một mask.',
  FROM_NOT_ON_FREE_BOUNDARY: 'Không tự hoàn thiện được: điểm vừa chấm phải neo trên biên tự do (chưa dính mask khác) của mask.',
  DISCONNECTED: 'Không tự hoàn thiện được: hai mask không liền nhau (cách hơn 2.5 px), không nối qua khoảng trống.',
  TARGET_OFF_RING: 'Không tự hoàn thiện được: mask đang trỏ không có biên tự do chung vòng với điểm vừa chấm.',
  NO_ROUTE: 'Không tự hoàn thiện được: điểm đích trùng điểm vừa chấm.',
};
type Marquee = { start: ImagePoint; end: ImagePoint; additive: boolean };
type PointerActivity =
  | { id: number; mode: 'pan'; lastClient: ImagePoint }
  | {
    id: number; mode: 'nodes'; start: ImagePoint; original: AnnotationPolygon[]; historyBefore?: AnnotationPolygon[]; nodeIds: Set<string>; polygonIds: Set<string>; moved: boolean; grab?: ImagePoint;
    /** Kéo + Shift (Select): polygon khác polygon đang kéo (tính một lần mỗi lần kéo), vị trí con trỏ cuối và kế hoạch neo hiện tại. */
    others?: AnnotationPolygon[]; lastPoint?: ImagePoint; anchor?: NodeAnchorPlan | null;
  }
  | { id: number; mode: 'marquee'; start: ImagePoint; additive: boolean; clickPolygonId?: string }
  | { id: number; mode: 'point'; pointBefore: BreakpointPoint[]; draggedPointId: string; moved: boolean }
  | { id: number; mode: 'polygons'; start: ImagePoint; original: AnnotationPolygon[]; polygonIds: Set<string>; moved: boolean }
  | { id: number; mode: 'cut'; last: ImagePoint }
  | { id: number; mode: 'rectangle'; start: ImagePoint; current: ImagePoint }
  | { id: number; mode: 'circle'; start: ImagePoint; current: ImagePoint; shiftKey: boolean; altKey: boolean };

const POLYGON_FILL = '#7c5cfa';
const POLYGON_STROKE = '#7c5cfa';
// Wart overlay temporarily hidden: const BREAKPOINT_COLOR = '#6d4ef2';
const ERASE_COLOR = '#f04438';
const CUT_COLOR = '#f04438';

const polygonPathCache = new WeakMap<AnnotationPolygon, Path2D>();
function polygonPath(polygon: AnnotationPolygon): Path2D {
  const cached = polygonPathCache.get(polygon);
  if (cached) return cached;
  const path = new Path2D();
  for (const ring of polygonRings(polygon)) {
    ring.forEach((node, index) => index === 0 ? path.moveTo(node.x, node.y) : path.lineTo(node.x, node.y));
    path.closePath();
  }
  polygonPathCache.set(polygon, path);
  return path;
}

// Level-of-detail outlines: when zoomed out, vertices far closer than a screen pixel only cost draw
// time. Each level doubles the simplification tolerance (image px) and is cached per polygon.
const LOD_BASE_TOLERANCE = 0.35;
const polygonLodCache = new WeakMap<AnnotationPolygon, Map<number, Path2D>>();
function polygonPathAt(polygon: AnnotationPolygon, scale: number): Path2D {
  const tolerance = 0.6 / scale;
  if (tolerance <= LOD_BASE_TOLERANCE) return polygonPath(polygon);
  const level = Math.min(16, Math.ceil(Math.log2(tolerance / LOD_BASE_TOLERANCE)));
  let levels = polygonLodCache.get(polygon);
  if (!levels) { levels = new Map(); polygonLodCache.set(polygon, levels); }
  const cached = levels.get(level);
  if (cached) return cached;
  const path = new Path2D();
  for (const ring of polygonRings(polygon)) {
    const simplified = simplifyRing(ring, LOD_BASE_TOLERANCE * 2 ** level);
    if (simplified.length < 3) continue;
    simplified.forEach((node, index) => index === 0 ? path.moveTo(node.x, node.y) : path.lineTo(node.x, node.y));
    path.closePath();
  }
  levels.set(level, path);
  return path;
}

/** One backing-store ratio for every screen-sized layer (capped; 1× on low-memory devices). */
const pixelRatio = () => renderPixelRatio(window.devicePixelRatio, (navigator as Navigator & { deviceMemory?: number }).deviceMemory);
const sameView = (a: View, b: View) => a.scale === b.scale && a.x === b.x && a.y === b.y;

/** Runs `task` when the main thread is idle (Safari has no requestIdleCallback: short timeout instead). */
const whenIdle = (task: () => void) => {
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(task, { timeout: 300 });
  else window.setTimeout(task, 30);
};

/**
 * Writes the binary pixel-center raster of `polygons` (opaque white, the rest transparent) into a
 * full-image canvas. Only the polygons' pixel rectangle is filled, span by span straight into 32-bit
 * words: no full-image ImageData and no per-pixel conversion loop.
 */
function putPolygonRaster(context: CanvasRenderingContext2D, polygons: AnnotationPolygon[], width: number, height: number) {
  const rect = polygonPixelRect(polygons, width, height);
  if (!rect) { context.clearRect(0, 0, width, height); return; }
  // putImageData replaces the rectangle entirely; clear only the strips around it.
  context.clearRect(0, 0, width, rect.top);
  context.clearRect(0, rect.bottom, width, height - rect.bottom);
  context.clearRect(0, rect.top, rect.left, rect.bottom - rect.top);
  context.clearRect(rect.right, rect.top, width - rect.right, rect.bottom - rect.top);
  const rectWidth = rect.right - rect.left;
  const image = context.createImageData(rectWidth, rect.bottom - rect.top);
  const words = new Uint32Array(image.data.buffer);
  forEachPolygonSpan(polygons, rect, (y, start, end) => {
    const row = (y - rect.top) * rectWidth - rect.left;
    words.fill(0xffffffff, row + start, row + end);
  });
  context.putImageData(image, rect.left, rect.top);
}

/** Image-pixel rectangle visible in a screen area of the given CSS size. */
function visibleImageRect(view: View, cssWidth: number, cssHeight: number, width: number, height: number): PolygonBounds {
  return {
    left: Math.max(0, Math.floor(-view.x / view.scale)),
    top: Math.max(0, Math.floor(-view.y / view.scale)),
    right: Math.min(width, Math.ceil((cssWidth - view.x) / view.scale)),
    bottom: Math.min(height, Math.ceil((cssHeight - view.y) / view.scale)),
  };
}

/**
 * Thêm chấm tròn của các đỉnh nằm trong khung nhìn vào `path`, mỗi ô lưới 8 px màn hình một chấm (`occupied` dùng
 * chung giữa các polygon). Dùng cho handle của polygon đang chọn và cho gợi ý neo: hàng nghìn đỉnh vẫn chỉ là
 * vài lệnh vẽ, chấm chồng nhau không vẽ lại.
 */
function addGridDots(
  path: Path2D, ring: PolygonNode[], radius: number, view: View, viewport: PolygonBounds, occupied: Set<number>,
  keep: (node: PolygonNode) => boolean = () => true, force: (node: PolygonNode) => boolean = () => false,
) {
  for (const node of ring) {
    if (!keep(node)) continue;
    if (node.x < viewport.left || node.x > viewport.right || node.y < viewport.top || node.y > viewport.bottom) continue;
    const cell = Math.floor((node.x * view.scale + view.x) / 8) * 65536 + Math.floor((node.y * view.scale + view.y) / 8);
    const forced = force(node);
    if (!forced && occupied.has(cell)) continue;
    occupied.add(cell);
    path.moveTo(node.x + radius, node.y);
    path.arc(node.x, node.y, radius, 0, Math.PI * 2);
  }
}

/** Polygons describe the mask only when POLYGON_SET is the last operation (no brush/reset after it). */
function polygonsAreCurrent(operations: MaskOperation[]) {
  return operations.at(-1)?.type === 'POLYGON_SET';
}

function lastPolygonSet(operations: MaskOperation[]): AnnotationPolygon[] {
  const polygonOperation = [...operations].reverse().find((operation) => operation.type === 'POLYGON_SET');
  return polygonOperation?.type === 'POLYGON_SET' ? clonePolygons(polygonOperation.polygons) : [];
}

function polygonsFromOperations(operations: MaskOperation[]): AnnotationPolygon[] {
  return polygonsAreCurrent(operations) ? lastPolygonSet(operations) : [];
}

function polygonOperation(polygons: AnnotationPolygon[]): MaskOperation[] {
  return [{ type: 'POLYGON_SET', polygons }];
}

const copyBreakpoints = (annotation: BreakpointAnnotation): BreakpointAnnotation => ({
  state: annotation.state,
  points: annotation.points.map((point) => ({ ...point })),
});

const toBlob = (canvas: HTMLCanvasElement) => new Promise<Blob>((resolve, reject) => {
  canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Không thể xuất mask.')), 'image/png');
});

function closestPointOnSegment(point: ImagePoint, start: ImagePoint, end: ImagePoint) {
  const segmentX = end.x - start.x;
  const segmentY = end.y - start.y;
  const lengthSquared = segmentX * segmentX + segmentY * segmentY;
  if (!lengthSquared) return { point: { ...start }, distance: Math.hypot(point.x - start.x, point.y - start.y) };
  const projection = Math.max(0, Math.min(1, ((point.x - start.x) * segmentX + (point.y - start.y) * segmentY) / lengthSquared));
  const projectedPoint = { x: start.x + projection * segmentX, y: start.y + projection * segmentY };
  return { point: projectedPoint, distance: Math.hypot(point.x - projectedPoint.x, point.y - projectedPoint.y) };
}

function closestPolygonEdge(polygon: AnnotationPolygon, point: ImagePoint) {
  let closest: { edgeIndex: number; ring: PolygonNode[]; point: ImagePoint; distance: number } | null = null;
  for (const ring of polygonRings(polygon)) {
    for (let edgeIndex = 0; edgeIndex < ring.length; edgeIndex += 1) {
      const candidate = closestPointOnSegment(point, ring[edgeIndex], ring[(edgeIndex + 1) % ring.length]);
      if (!closest || candidate.distance < closest.distance) closest = { edgeIndex, ring, ...candidate };
    }
  }
  return closest;
}

const EditorCanvas = forwardRef<EditorCanvasHandle, Props>(function EditorCanvas(props, ref) {
  const {
    paintMode,
    height,
    imageUrl,
    initialBreakpoints,
    initialHumanAction,
    initialOperations,
    localMaskBlob,
    maskOpacity,
    onChange,
    onMessage,
    onReady,
    onHistoryChange,
    onPaintDraftChange,
    onPolygonComplete,
    onSelectionChange,
    onZoomChange,
    predictionUrl,
    currentMaskUrl,
    showMask,
    colorMode = 'label',
    magnet = false,
    brightness = 1,
    edgeStrength = 0,
    onViewChange,
    tool,
    width,
  } = props;
  const viewportRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLCanvasElement>(null);
  const maskLayerRef = useRef<HTMLCanvasElement>(null);
  const vectorLayerRef = useRef<HTMLCanvasElement>(null);
  // Polygon being drawn and the selection marquee: tiny, redrawn per move, so the photo stays untouched.
  const draftLayerRef = useRef<HTMLCanvasElement>(null);
  // Off-DOM back buffer for dirty-rectangle redraws of the vector layer (see renderVectorLayer).
  const vectorBufferRef = useRef<HTMLCanvasElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  // Ảnh đã làm rõ biên (unsharp mask) khi edgeStrength > 0; null = dùng ảnh gốc. Chỉ đổi hiển thị.
  const enhancedPhotoRef = useRef<HTMLCanvasElement | null>(null);
  // [full photo, ½, ¼, …]: zoomed out, the stage samples the smallest level that still covers the screen.
  const photoLevelsRef = useRef<Array<HTMLImageElement | HTMLCanvasElement>>([]);
  const pyramidSourceRef = useRef<HTMLImageElement | HTMLCanvasElement | null>(null);
  // Decoded prediction; its normalized binary canvas (predictionRef) is only built when reset/accept needs it.
  const predictionImageRef = useRef<HTMLImageElement | null>(null);
  const predictionRef = useRef<HTMLCanvasElement | null>(null);
  const maskRef = useRef<HTMLCanvasElement | null>(null);
  const tintRef = useRef<HTMLCanvasElement | null>(null);
  const viewRef = useRef<View>({ scale: 1, x: 0, y: 0 });
  const fittedRef = useRef(false);
  const readyRef = useRef(false);
  const pointerRef = useRef<PointerActivity | null>(null);
  // Brush strokes saved after a POLYGON_SET make the saved raster authoritative: those polygons are
  // stale. They only carry labels/ids into the next vectorization and are never painted over the mask.
  const [initialPolygonData] = useState(() => ({
    polygons: polygonsFromOperations(initialOperations),
    identity: lastPolygonSet(initialOperations),
  }));
  const polygonModeRef = useRef(polygonsAreCurrent(initialOperations));
  const operationsRef = useRef<MaskOperation[]>([...initialOperations]);
  const polygonsRef = useRef<AnnotationPolygon[]>(initialPolygonData.polygons);
  const initialRevision = initialOperations.reduce((revision, operation) => (
    operation.type === 'BRUSH_ADD' || operation.type === 'BRUSH_ERASE'
      ? Math.max(revision, operation.revision ?? 0) : revision
  ), 0);
  const maskRevisionRef = useRef(initialRevision);
  const vectorRevisionRef = useRef(polygonModeRef.current ? initialRevision : -1);
  const vectorStatusRef = useRef<VectorCache['status']>(polygonModeRef.current ? 'READY' : 'EMPTY');
  const vectorCacheRef = useRef<VectorCache>({
    revision: vectorRevisionRef.current,
    status: vectorStatusRef.current,
    polygons: initialPolygonData.identity,
  });
  const historyUndoRef = useRef<HistoryEntry[]>([]);
  const historyRedoRef = useRef<HistoryEntry[]>([]);
  const selectedNodeIdsRef = useRef(new Set<string>());
  const selectedPolygonIdsRef = useRef(new Set<string>());
  // New polygon being placed point by point, with its own per-point undo/redo (see polygon-draft.ts).
  const draftRef = useRef(new PolygonDraft());
  // Công cụ đã bắt đầu bản nháp (P hoặc Paint): đổi sang công cụ khác ngoài Pan thì hủy bản nháp.
  const draftToolRef = useRef<EditorTool | null>(null);
  // Xem trước kéo + Shift trong Select: các đường tự hoàn thiện và điểm neo (vẽ trên lớp draft).
  const nodeAnchorPreviewRef = useRef<{ routes: ImagePoint[][]; target: ImagePoint } | null>(null);
  // Hàm xem trước kéo node mới nhất (nhấn/nhả Shift giữa lúc kéo gọi lại theo vị trí con trỏ cuối).
  const nodeDragRef = useRef<(active: Extract<PointerActivity, { mode: 'nodes' | 'polygons' }>, point: ImagePoint, shift: boolean) => void>(() => undefined);
  const draftLayerDrawnRef = useRef(false);
  const hoveredNodeRef = useRef<PolygonNode | null>(null);
  const lastHistoryRef = useRef('');
  const polygonHoverRef = useRef<ImagePoint | null>(null);
  // Điểm neo dưới con trỏ (P/Paint) để vẽ vòng chỉ báo.
  const snapTargetRef = useRef<AnchorTarget | null>(null);
  // Xem trước auto anchor (giữ Shift) và vị trí con trỏ thật (chưa bắt dính) khi vẽ polygon.
  const draftAutofillRef = useRef<AutoAnchorResult | null>(null);
  const polygonCursorRef = useRef<ImagePoint | null>(null);
  // Điểm nháp vừa chấm bằng một lần nhấp: nhấp đúp ngay tại đó (lần nhấp đầu của nhấp đúp đã chấm nó) không hoàn tất.
  /**
   * HOÀN TẤT BẢN NHÁP = hai lần nhấp TRÚNG cùng một điểm đã chấm trong DOUBLE_CLICK_MS (người dùng xác nhận
   * 2026-11-06, mở rộng 2026-11-16: bất kỳ điểm nào, kể cả điểm vừa vẽ — cần cho đường cắt 2 điểm của Paint (−)).
   *
   * Tự đếm ở pointerdown, KHÔNG dựa vào sự kiện `dblclick` của trình duyệt (sửa 2026-11-17): chấm một điểm rồi nhấp
   * đúp ngay lên nó bị trình duyệt gộp thành chuỗi nhấp 1-2-3 — `dblclick` nổ ở cú thứ HAI (lúc điểm vừa mới sinh
   * ra, giống hệt nhấp đúp ở chỗ trống) còn cú thứ ba không sinh `dblclick` nào, nên thao tác tự nhiên nhất không
   * bao giờ hoàn tất. Cú nhấp TẠO điểm không được tính là "trúng": nhấp đúp ở chỗ trống vẫn chỉ để lại một điểm.
   */
  const draftTouchRef = useRef<{ id: string; time: number; count: number } | null>(null);
  /** Vừa hoàn tất bằng nhấp đúp: bỏ qua cú nhấp thừa của cùng chuỗi tại chỗ đó (không chấm điểm mồ côi mới). */
  const draftCompletedAtRef = useRef<{ time: number; x: number; y: number } | null>(null);
  /**
   * Paint (−) (2026-11-28, quyết định của agent AD2): điểm vừa chấm và lúc chấm. Nhấp lần nữa trúng chính điểm đó trong
   * DOUBLE_CLICK_MS = "nhấp điểm cuối bằng nhấp đúp" → kết thúc ĐƯỜNG MỞ (cắt). Chỉ ở Paint (−); P/Paint (+) giữ hợp đồng
   * 2026-11-17 (nhấp đúp chỗ trống chỉ chấm điểm).
   */
  const draftLastAddedRef = useRef<{ id: string; time: number } | null>(null);
  /** Cú nhấp đặt điểm đầu Paint (−) vừa bị từ chối vì xa biên (D5): ô hướng dẫn hiện ✗. */
  const subtractStartRejectedRef = useRef(false);
  const paintDraftKeyRef = useRef('');
  /** Kết quả "điểm cuối tới biên" theo id điểm cuối: chỉ tính lại khi bản nháp đổi, không theo pointer-move. */
  const endReachCacheRef = useRef<{ id: string; value: boolean } | null>(null);
  /**
   * Đường cắt CHỜ của Paint (−), theo id mask (spec người dùng 2026-11-16, Rule 3): đường 2 điểm chưa chia được mask
   * không tạo ID mới mà được giữ ở đây; mỗi đường mới được đánh giá cùng toàn bộ đường chờ (mask-cut.ts). Chỉ sống
   * trong phiên chỉnh sửa — mô hình polygon không lưu được khe hở rộng 0; Esc (khi không có bản nháp) bỏ hết.
   */
  const pendingCutsRef = useRef<Map<string, CutSegment[]>>(new Map());
  const magnetRef = useRef(magnet);
  // Điểm của mask khác mà node đang kéo đã dính vào (magnet), vẽ vòng chỉ báo trên lớp draft.
  const magnetTargetRef = useRef<ImagePoint | null>(null);
  const horizontalBarRef = useRef<HTMLDivElement>(null);
  const verticalBarRef = useRef<HTMLDivElement>(null);
  const scrollMetricsRef = useRef({
    h: { total: 1, size: 1, track: 1, thumb: 1, start: 0 },
    v: { total: 1, size: 1, track: 1, thumb: 1, start: 0 },
  });
  const scrollDragRef = useRef<{ axis: 'h' | 'v'; pointerId: number; last: number } | null>(null);
  const anchorHoverRef = useRef<{ polygon: AnnotationPolygon; edgeIndex: number; point: ImagePoint } | null>(null);
  const enclosedPocketHoverRef = useRef<AnnotationPolygon | null>(null);
  const enclosedPocketCursorRef = useRef<ImagePoint | null>(null);
  const cutPathRef = useRef<PolygonNode[]>([]);
  const suppressContextMenuSelectionRef = useRef(false);
  const paintModeRef = useRef(paintMode);
  const marqueeRef = useRef<Marquee | null>(null);
  const breakpointsRef = useRef(copyBreakpoints(initialBreakpoints));
  const pointUndoRef = useRef<BreakpointPoint[][]>([]);
  const pointRedoRef = useRef<BreakpointPoint[][]>([]);
  const selectedPointIdRef = useRef<string | null>(null);
  const humanActionRef = useRef(initialHumanAction);
  const displayRef = useRef({ showMask, maskOpacity, colorMode });
  const toolRef = useRef(tool);
  const renderFrameRef = useRef<number | null>(null);
  const brushWorkerRef = useRef<Worker | null>(null);
  const pyramidBuildRef = useRef(0);
  // Worker mask is synced lazily: false means maskRef changed wholesale and must be re-sent.
  const workerSyncedRef = useRef(false);
  // Polygons whose binary raster has not been written to maskRef yet (export/brush only need it later).
  const pendingMaskPolygonsRef = useRef<AnnotationPolygon[] | null>(null);
  const vectorSourceRef = useRef(new Map<string, AnnotationPolygon>());
  const workerMessageRef = useRef<(response: MaskWorkerResponse) => void>(() => undefined);
  const vectorizeTimerRef = useRef<number | null>(null);
  const scheduleVectorizationRef = useRef<(delay?: number) => void>(() => undefined);
  const workerRasterRevisionRef = useRef(initialRevision);
  const vectorizingRevisionRef = useRef<number | null>(null);
  const vectorWaitersRef = useRef(new Map<number, Array<() => void>>());
  // Screen-space layers remember the view they were drawn at. Zoom/pan only moves them with a CSS
  // transform (GPU) until the gesture settles; then they are redrawn sharp at the new view.
  const layerViewRef = useRef<{ mask: View | null; vectors: View | null }>({ mask: null, vectors: null });
  // Each layer is redrawn only when its own content changed: `stage` = background + photo (view
  // changes, resize), `draft` = draft polygon + marquee, `mask` / `vectors` (optionally only the dirty
  // rectangle `maskRect` / `vectorsRect`, in image pixels).
  const dirtyRef = useRef<{
    stage: boolean; draft: boolean; mask: boolean; maskRect: PolygonBounds | null; vectors: boolean; vectorsRect: PolygonBounds | null;
  }>({ stage: true, draft: true, mask: true, maskRect: null, vectors: true, vectorsRect: null });
  const settleTimerRef = useRef<number | null>(null);
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      brushWorkerRef.current?.terminate();
      brushWorkerRef.current = null;
      for (const timer of [vectorizeTimerRef, settleTimerRef]) {
        if (timer.current !== null) window.clearTimeout(timer.current);
        timer.current = null;
      }
    };
  }, []);

  // Once brush edits are vectorized for the current mask revision, save those polygons as the single
  // source of truth: reopening, ZIP export and version previews all read the last POLYGON_SET.
  const vectorsCurrent = useCallback(() => (
    vectorRevisionRef.current === maskRevisionRef.current && vectorStatusRef.current === 'READY'
  ), []);

  const captureDocument = useCallback((): DocumentState => ({
    operations: [...operationsRef.current],
    polygons: polygonsRef.current,
    vectorsCurrent: vectorsCurrent(),
  }), [vectorsCurrent]);

  const currentOperations = useCallback((): MaskOperation[] => {
    const operations = operationsRef.current;
    return vectorsCurrent() && operations.some(isBrushOperation) && !polygonsAreCurrent(operations)
      ? polygonOperation(polygonsRef.current)
      : [...operations];
  }, [vectorsCurrent]);

  const notifyChange = useCallback((
    nextHumanAction = humanActionRef.current,
    polygons = polygonsRef.current,
  ) => {
    onChange({
      humanAction: nextHumanAction,
      breakpoints: copyBreakpoints(breakpointsRef.current),
      maskOperations: currentOperations(),
      polygons,
    });
  }, [currentOperations, onChange]);

  const notifySelection = useCallback(() => {
    onSelectionChange([...selectedPolygonIdsRef.current]);
  }, [onSelectionChange]);

  const ensureMaskRaster = useCallback(() => {
    const polygons = pendingMaskPolygonsRef.current;
    const context = maskRef.current?.getContext('2d', { willReadFrequently: true });
    if (!polygons || !context) return;
    // Saved/imported data can contain a degenerate ring (<3 nodes, NaN). Throwing here would leave the
    // prediction raster in place and the next stroke would merge into the wrong mask, so skip those rings.
    const validRing = (ring: PolygonNode[] | undefined) => Array.isArray(ring) && ring.length >= 3
      && ring.every((node) => Number.isFinite(node.x) && Number.isFinite(node.y));
    const drawable = polygons.flatMap((polygon) => validRing(polygon.nodes)
      ? [{ ...polygon, holes: polygon.holes?.filter(validRing) }] : []);
    putPolygonRaster(context, drawable, width, height);
    pendingMaskPolygonsRef.current = null;
  }, [height, width]);

  // Worker chỉ còn dùng để chuyển một lần mask CHỈ CÓ RASTER (mask dự đoán, Khôi phục mask ban đầu, annotation
  // brush cũ) sang polygon; Paint không còn ghi pixel nên không gửi vùng thay đổi nào (2026-11-12).
  const syncWorkerMask = useCallback(() => {
    const worker = brushWorkerRef.current;
    const context = maskRef.current?.getContext('2d', { willReadFrequently: true });
    if (!worker || !context || workerSyncedRef.current) return;
    ensureMaskRaster();
    const imageData = context.getImageData(0, 0, width, height);
    worker.postMessage(
      { type: 'INIT_MASK', revision: maskRevisionRef.current, width, height, imageData } satisfies MaskWorkerRequest,
      [imageData.data.buffer],
    );
    workerSyncedRef.current = true;
  }, [ensureMaskRaster, height, width]);

  /**
   * Stage: background + photo only, redrawn when the view or the canvas size changes (never for a
   * selection, node drag, draft point or brush commit). Zoomed out, the photo is sampled from the
   * pyramid level closest to screen resolution instead of resampling the full image every frame.
   */
  const renderNow = useCallback((): 'skipped' | 'drawn' | 'resized' => {
    const stage = stageRef.current;
    const image = enhancedPhotoRef.current ?? imageRef.current;
    if (!stage || !image || !readyRef.current) return 'skipped';
    const context = stage.getContext('2d');
    if (!context) return 'skipped';
    const rect = stage.getBoundingClientRect();
    const ratio = pixelRatio();
    const pixelWidth = Math.max(1, Math.round(rect.width * ratio));
    const pixelHeight = Math.max(1, Math.round(rect.height * ratio));
    let resized = false;
    for (const canvas of [stage, maskLayerRef.current, vectorLayerRef.current, draftLayerRef.current]) {
      if (canvas && (canvas.width !== pixelWidth || canvas.height !== pixelHeight)) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
        resized = true;
      }
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, rect.width, rect.height);
    context.fillStyle = '#f1f3f7';
    context.fillRect(0, 0, rect.width, rect.height);

    const view = viewRef.current;
    const visible = visibleImageRect(view, rect.width, rect.height, width, height);
    context.save();
    context.translate(view.x, view.y);
    context.scale(view.scale, view.scale);
    if (visible.right > visible.left && visible.bottom > visible.top) {
      // Only the visible part of the photo. Real pixels when zoomed in (no blur), smooth when zoomed out.
      context.imageSmoothingEnabled = view.scale < 1.5;
      context.imageSmoothingQuality = 'medium';
      const visibleWidth = visible.right - visible.left;
      const visibleHeight = visible.bottom - visible.top;
      const levels = photoLevelsRef.current;
      const level = photoLevelFor(view.scale, ratio, levels.length);
      const source = levels[level] ?? image;
      const scaleX = level ? (source as HTMLCanvasElement).width / width : 1;
      const scaleY = level ? (source as HTMLCanvasElement).height / height : 1;
      context.drawImage(source, visible.left * scaleX, visible.top * scaleY, visibleWidth * scaleX, visibleHeight * scaleY,
        visible.left, visible.top, visibleWidth, visibleHeight);
    }
    context.restore();
    return resized ? 'resized' : 'drawn';
  }, [height, width]);

  /** Draft polygon (with the hover preview edge) and the selection marquee, in screen space. */
  const renderDraftLayer = useCallback(() => {
    const layer = draftLayerRef.current;
    const context = layer?.getContext('2d');
    if (!layer || !context) return;
    const draft = draftRef.current.nodes;
    const marquee = marqueeRef.current;
    if (!draft.length && !marquee && !pendingCutsRef.current.size && !magnetTargetRef.current && !nodeAnchorPreviewRef.current && !anchorHoverRef.current && !enclosedPocketHoverRef.current && !snapTargetRef.current && !cutPathRef.current.length && !['rectangle', 'circle'].includes(pointerRef.current?.mode ?? '')) {
      // Nothing to show: clear once, then skip until something is drawn again.
      if (draftLayerDrawnRef.current) { context.setTransform(1, 0, 0, 1, 0, 0); context.clearRect(0, 0, layer.width, layer.height); }
      draftLayerDrawnRef.current = false;
      return;
    }
    draftLayerDrawnRef.current = true;
    const ratio = pixelRatio();
    const view = viewRef.current;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, layer.width, layer.height);
    context.setTransform(ratio * view.scale, 0, 0, ratio * view.scale, ratio * view.x, ratio * view.y);
    const display = displayRef.current;
    if (draft.length) {
      const hover = polygonHoverRef.current;
      const autofill = draftAutofillRef.current;
      // Paint (−): bản nháp đỏ để biết polygon sẽ trừ khỏi mask; P và Paint (+) giữ màu tím.
      const subtract = toolRef.current === 'brush' && paintModeRef.current === 'subtract';
      const draftFill = subtract ? ERASE_COLOR : POLYGON_FILL;
      const draftStroke = subtract ? ERASE_COLOR : '#6d4ef2';
      // Đang xem trước auto anchor: bản nháp kèm các điểm sẽ chèn; không kéo cạnh tới con trỏ (con trỏ nằm trong mask).
      const preview = autofill ? [...draft, ...autofill.nodes] : hover ? [...draft, { id: 'preview', ...hover }] : draft;
      // Paint (−) (2026-11-28, D4): đường MỞ là đường cắt nên vẽ nét đứt không tô, không cạnh khép; chỉ khi con trỏ về
      // điểm đầu của bản nháp ≥ 3 điểm mới xem trước hình khép kín tô đỏ (sẽ trừ). Trước đây 2 điểm + con trỏ = tam giác tô.
      const closing = subtract && isClosingHover(draft, polygonCursorRef.current, 14 / view.scale);
      context.beginPath();
      if (subtract && !closing) {
        preview.forEach((node, index) => index === 0 ? context.moveTo(node.x, node.y) : context.lineTo(node.x, node.y));
        context.setLineDash([8 / view.scale, 5 / view.scale]);
        context.lineWidth = 2 / view.scale;
        context.strokeStyle = autofill ? '#10b981' : draftStroke;
        context.stroke();
        context.setLineDash([]);
        if (draft.length >= 3) {
          // Vòng rỗng quanh điểm đầu: nhấp đúp ở đây để khép kín và trừ.
          context.beginPath();
          context.arc(draft[0].x, draft[0].y, 9 / view.scale, 0, Math.PI * 2);
          context.lineWidth = 1.5 / view.scale;
          context.strokeStyle = draftStroke;
          context.stroke();
        }
      } else if (subtract ? draft.length >= 3 : preview.length >= 3) {
        drawSmoothClosedPath(context, preview, 0.08, polygonsRef.current);
        context.globalAlpha = Math.min(0.72, Math.max(0.2, display.maskOpacity * 0.85));
        context.fillStyle = draftFill;
        context.fill();
        context.globalAlpha = 1;
        context.setLineDash([8 / view.scale, 5 / view.scale]);
        context.lineWidth = 2 / view.scale;
        context.strokeStyle = autofill ? '#10b981' : draftStroke;
        context.stroke();
        context.setLineDash([]);
      } else {
        preview.forEach((node, index) => index === 0 ? context.moveTo(node.x, node.y) : context.lineTo(node.x, node.y));
        context.lineWidth = 2 / view.scale;
        context.strokeStyle = draftStroke;
        context.stroke();
      }
      for (const node of draft) {
        context.beginPath();
        context.arc(node.x, node.y, 3.5 / view.scale, 0, Math.PI * 2);
        context.fillStyle = subtract ? ERASE_COLOR : '#7c5cfa';
        context.fill();
      }
      if (autofill) {
        // Đường bám biên từ điểm vừa chấm qua các điểm sẽ chèn (tới điểm đầu nếu đường khép polygon).
        const route = [draft[draft.length - 1], ...autofill.nodes, ...(autofill.closesToStart ? [draft[0]] : [])];
        context.beginPath();
        route.forEach((node, index) => {
          if (index === 0) context.moveTo(node.x, node.y);
          else context.lineTo(node.x, node.y);
        });
        context.lineWidth = 2.5 / view.scale;
        context.strokeStyle = '#10b981';
        context.stroke();
        for (const node of autofill.nodes) {
          context.beginPath();
          context.arc(node.x, node.y, 2.5 / view.scale, 0, Math.PI * 2);
          context.fillStyle = '#10b981';
          context.fill();
        }
      }
    }

    const enclosedPocket = enclosedPocketHoverRef.current;
    if (toolRef.current === 'polygon' && !draft.length && enclosedPocket && !pointerRef.current) {
      context.save();
      context.beginPath();
      drawSmoothClosedPath(context, enclosedPocket.nodes, 0.08, polygonsRef.current);
      context.globalAlpha = Math.min(0.65, Math.max(0.25, display.maskOpacity * 0.85));
      context.fillStyle = '#10b981';
      context.fill();
      context.globalAlpha = 1;
      context.setLineDash([6 / view.scale, 4 / view.scale]);
      context.lineWidth = 2.5 / view.scale;
      context.strokeStyle = '#10b981';
      context.stroke();
      context.setLineDash([]);

      for (const node of enclosedPocket.nodes) {
        context.beginPath();
        context.arc(node.x, node.y, 2.5 / view.scale, 0, Math.PI * 2);
        context.fillStyle = '#10b981';
        context.fill();
      }

      if (enclosedPocketCursorRef.current) {
        const pt = enclosedPocketCursorRef.current;
        context.font = `600 ${11 / view.scale}px ui-sans-serif, system-ui, sans-serif`;
        const text = '+ Điền kín vùng (click)';
        const tw = context.measureText(text).width;
        const bx = pt.x + 8 / view.scale;
        const by = pt.y - 10 / view.scale;
        context.fillStyle = 'rgba(16, 185, 129, 0.95)';
        context.fillRect(bx, by - 12 / view.scale, tw + 8 / view.scale, 16 / view.scale);
        context.fillStyle = '#ffffff';
        context.textBaseline = 'middle';
        context.fillText(text, bx + 4 / view.scale, by - 4 / view.scale);
      }
      context.restore();
    }

    const cutPath = cutPathRef.current;
    if (cutPath.length) {
      context.beginPath();
      cutPath.forEach((node, index) => index === 0 ? context.moveTo(node.x, node.y) : context.lineTo(node.x, node.y));
      context.setLineDash([10 / view.scale, 6 / view.scale]);
      context.lineWidth = 3 / view.scale;
      context.strokeStyle = CUT_COLOR;
      context.stroke();
      context.setLineDash([]);
      for (const node of cutPath) {
        context.beginPath();
        context.arc(node.x, node.y, 4 / view.scale, 0, Math.PI * 2);
        context.fillStyle = CUT_COLOR;
        context.fill();
      }
    }

    if (marquee) {
      context.fillStyle = 'rgba(124, 92, 250, .12)';
      context.strokeStyle = '#7c5cfa';
      context.lineWidth = 1 / view.scale;
      context.fillRect(marquee.start.x, marquee.start.y, marquee.end.x - marquee.start.x, marquee.end.y - marquee.start.y);
      context.strokeRect(marquee.start.x, marquee.start.y, marquee.end.x - marquee.start.x, marquee.end.y - marquee.start.y);
    }

    const activePointer = pointerRef.current;
    if (activePointer?.mode === 'rectangle') {
      const minX = Math.min(activePointer.start.x, activePointer.current.x);
      const maxX = Math.max(activePointer.start.x, activePointer.current.x);
      const minY = Math.min(activePointer.start.y, activePointer.current.y);
      const maxY = Math.max(activePointer.start.y, activePointer.current.y);
      const rectW = maxX - minX;
      const rectH = maxY - minY;
      if (rectW > 0 && rectH > 0) {
        context.save();
        context.beginPath();
        context.rect(minX, minY, rectW, rectH);
        context.globalAlpha = Math.min(0.72, Math.max(0.2, display.maskOpacity * 0.85));
        context.fillStyle = POLYGON_FILL;
        context.fill();
        context.globalAlpha = 1;
        context.setLineDash([8 / view.scale, 5 / view.scale]);
        context.lineWidth = 2 / view.scale;
        context.strokeStyle = '#6d4ef2';
        context.stroke();
        context.setLineDash([]);
        const corners = [
          { x: minX, y: minY },
          { x: maxX, y: minY },
          { x: maxX, y: maxY },
          { x: minX, y: maxY },
        ];
        for (const corner of corners) {
          context.beginPath();
          context.arc(corner.x, corner.y, 3.5 / view.scale, 0, Math.PI * 2);
          context.fillStyle = '#ffffff';
          context.fill();
          context.lineWidth = 1.5 / view.scale;
          context.strokeStyle = '#6d4ef2';
          context.stroke();
        }
        const text = `${Math.round(rectW)} × ${Math.round(rectH)} px`;
        context.font = `700 ${11 / view.scale}px ui-sans-serif, system-ui, sans-serif`;
        const textWidth = context.measureText(text).width + 10 / view.scale;
        const tagHeight = 18 / view.scale;
        context.fillStyle = 'rgba(16, 24, 40, 0.88)';
        context.fillRect(minX, Math.max(0, minY - tagHeight - 5 / view.scale), textWidth, tagHeight);
        context.fillStyle = '#ffffff';
        context.textBaseline = 'middle';
        context.fillText(text, minX + 5 / view.scale, Math.max(tagHeight / 2, minY - tagHeight / 2 - 5 / view.scale));
        context.restore();
      }
    }

    if (activePointer?.mode === 'circle') {
      let cx: number;
      let cy: number;
      let rx: number;
      let ry: number;
      if (activePointer.altKey) {
        cx = activePointer.start.x;
        cy = activePointer.start.y;
        if (activePointer.shiftKey) {
          const r = Math.hypot(activePointer.current.x - activePointer.start.x, activePointer.current.y - activePointer.start.y);
          rx = r;
          ry = r;
        } else {
          rx = Math.abs(activePointer.current.x - activePointer.start.x);
          ry = Math.abs(activePointer.current.y - activePointer.start.y);
        }
      } else {
        const minX = Math.min(activePointer.start.x, activePointer.current.x);
        const maxX = Math.max(activePointer.start.x, activePointer.current.x);
        const minY = Math.min(activePointer.start.y, activePointer.current.y);
        const maxY = Math.max(activePointer.start.y, activePointer.current.y);
        rx = (maxX - minX) / 2;
        ry = (maxY - minY) / 2;
        if (activePointer.shiftKey) {
          const r = Math.max(rx, ry);
          rx = r;
          ry = r;
          cx = activePointer.start.x < activePointer.current.x ? activePointer.start.x + r : activePointer.start.x - r;
          cy = activePointer.start.y < activePointer.current.y ? activePointer.start.y + r : activePointer.start.y - r;
        } else {
          cx = minX + rx;
          cy = minY + ry;
        }
      }
      if (rx > 0 && ry > 0) {
        context.save();
        context.beginPath();
        context.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
        context.globalAlpha = Math.min(0.72, Math.max(0.2, display.maskOpacity * 0.85));
        context.fillStyle = POLYGON_FILL;
        context.fill();
        context.globalAlpha = 1;
        context.setLineDash([8 / view.scale, 5 / view.scale]);
        context.lineWidth = 2 / view.scale;
        context.strokeStyle = '#6d4ef2';
        context.stroke();
        context.setLineDash([]);
        context.beginPath();
        context.arc(cx, cy, 2.5 / view.scale, 0, Math.PI * 2);
        context.fillStyle = '#6d4ef2';
        context.fill();
        const tagText = Math.abs(rx - ry) < 1
          ? `R: ${Math.round(rx)} px`
          : `${Math.round(rx * 2)} × ${Math.round(ry * 2)} px`;
        context.font = `700 ${11 / view.scale}px ui-sans-serif, system-ui, sans-serif`;
        const textWidth = context.measureText(tagText).width + 10 / view.scale;
        const tagHeight = 18 / view.scale;
        context.fillStyle = 'rgba(16, 24, 40, 0.88)';
        context.fillRect(cx - textWidth / 2, Math.max(0, cy - ry - tagHeight - 5 / view.scale), textWidth, tagHeight);
        context.fillStyle = '#ffffff';
        context.textBaseline = 'middle';
        context.textAlign = 'center';
        context.fillText(tagText, cx, Math.max(tagHeight / 2, cy - ry - tagHeight / 2 - 5 / view.scale));
        context.restore();
      }
    }

    const anchorHover = anchorHoverRef.current;
    if (toolRef.current === 'anchor' && anchorHover && !pointerRef.current) {
      context.save();
      const nodes = anchorHover.polygon.nodes;
      const n = nodes.length;
      const i = anchorHover.edgeIndex;
      const edgeStart = nodes[i];
      const edgeEnd = nodes[(i + 1) % n];
      if (edgeStart && edgeEnd) {
        context.beginPath();
        context.moveTo(edgeStart.x, edgeStart.y);
        if (n >= 3) {
          const prev = nodes[(i - 1 + n) % n];
          const next2 = nodes[(i + 2) % n];
          const { cp1, cp2 } = getSmoothSegmentControlPoints(prev, edgeStart, edgeEnd, next2, 0.16);
          context.bezierCurveTo(cp1.x, cp1.y, cp2.x, cp2.y, edgeEnd.x, edgeEnd.y);
        } else {
          context.lineTo(edgeEnd.x, edgeEnd.y);
        }
        context.lineWidth = 2 / view.scale;
        context.strokeStyle = '#6d4ef2';
        context.stroke();
      }

      const r = 3.2 / view.scale;
      context.beginPath();
      context.arc(anchorHover.point.x, anchorHover.point.y, r, 0, Math.PI * 2);
      context.fillStyle = '#ffffff';
      context.fill();
      context.lineWidth = 1.4 / view.scale;
      context.strokeStyle = '#6d4ef2';
      context.stroke();

      const plusR = 1.6 / view.scale;
      context.beginPath();
      context.moveTo(anchorHover.point.x - plusR, anchorHover.point.y);
      context.lineTo(anchorHover.point.x + plusR, anchorHover.point.y);
      context.moveTo(anchorHover.point.x, anchorHover.point.y - plusR);
      context.lineTo(anchorHover.point.x, anchorHover.point.y + plusR);
      context.lineWidth = 1.1 / view.scale;
      context.strokeStyle = '#6d4ef2';
      context.stroke();

      const badge = 'Thêm & kéo anchor';
      context.font = `600 ${9 / view.scale}px ui-sans-serif, system-ui, sans-serif`;
      const badgeW = context.measureText(badge).width + 8 / view.scale;
      const badgeH = 16 / view.scale;
      const badgeX = anchorHover.point.x + 8 / view.scale;
      const badgeY = Math.max(0, anchorHover.point.y - badgeH - 3 / view.scale);
      context.fillStyle = 'rgba(16, 24, 40, 0.88)';
      context.fillRect(badgeX, badgeY, badgeW, badgeH);
      context.fillStyle = '#ffffff';
      context.textBaseline = 'middle';
      context.textAlign = 'left';
      context.fillText(badge, badgeX + 4 / view.scale, badgeY + badgeH / 2);
      context.restore();
    }

    const snapTarget = snapTargetRef.current;
    if (snapTarget && (isDraftTool(toolRef.current) || toolRef.current === 'anchor')) {
      context.save();
      context.beginPath();
      context.arc(snapTarget.point.x, snapTarget.point.y, 6.5 / view.scale, 0, Math.PI * 2);
      context.strokeStyle = '#10b981';
      context.lineWidth = 2 / view.scale;
      context.stroke();
      context.beginPath();
      context.arc(snapTarget.point.x, snapTarget.point.y, 2.5 / view.scale, 0, Math.PI * 2);
      context.fillStyle = '#10b981';
      context.fill();

      if (isDraftTool(toolRef.current) && !snapTarget.vertexId) {
        context.font = `600 ${11 / view.scale}px ui-sans-serif, system-ui, sans-serif`;
        const text = '+ Tạo anchor trên biên';
        const tw = context.measureText(text).width;
        const bx = snapTarget.point.x + 8 / view.scale;
        const by = snapTarget.point.y - 10 / view.scale;
        context.fillStyle = 'rgba(16, 185, 129, 0.9)';
        context.fillRect(bx, by - 12 / view.scale, tw + 8 / view.scale, 16 / view.scale);
        context.fillStyle = '#ffffff';
        context.textBaseline = 'middle';
        context.fillText(text, bx + 4 / view.scale, by - 4 / view.scale);
      }
      context.restore();
    }

    // Đường cắt chờ của Paint (−): nét đỏ đứt trên mask còn tồn tại (mask đã mất thì đường của nó không vẽ).
    if (pendingCutsRef.current.size) {
      const alive = new Set(polygonsRef.current.map((polygon) => polygon.id));
      context.beginPath();
      for (const [polygonId, segments] of pendingCutsRef.current) {
        if (!alive.has(polygonId)) continue;
        for (const segment of segments) {
          context.moveTo(segment.a.x, segment.a.y);
          context.lineTo(segment.b.x, segment.b.y);
        }
      }
      context.setLineDash([6 / view.scale, 4 / view.scale]);
      context.lineWidth = 2 / view.scale;
      context.strokeStyle = ERASE_COLOR;
      context.stroke();
      context.setLineDash([]);
    }

    const magnetTarget = magnetTargetRef.current;
    if (magnetTarget) {
      context.beginPath();
      context.arc(magnetTarget.x, magnetTarget.y, 7 / view.scale, 0, Math.PI * 2);
      context.lineWidth = 2 / view.scale;
      context.strokeStyle = '#10b981';
      context.stroke();
    }

    // Kéo + Shift (Select): đường tự hoàn thiện dọc biên mask đích và điểm neo.
    const nodeAnchor = nodeAnchorPreviewRef.current;
    if (nodeAnchor) {
      context.lineWidth = 2.5 / view.scale;
      context.strokeStyle = '#10b981';
      for (const route of nodeAnchor.routes) {
        context.beginPath();
        route.forEach((point, index) => index === 0 ? context.moveTo(point.x, point.y) : context.lineTo(point.x, point.y));
        context.stroke();
        for (const point of route.slice(1, -1)) {
          context.beginPath();
          context.arc(point.x, point.y, 2.5 / view.scale, 0, Math.PI * 2);
          context.fillStyle = '#10b981';
          context.fill();
        }
      }
      context.beginPath();
      context.arc(nodeAnchor.target.x, nodeAnchor.target.y, 7 / view.scale, 0, Math.PI * 2);
      context.lineWidth = 2 / view.scale;
      context.stroke();
    }

    /* Wart overlay temporarily hidden (re-enable here, on the draft layer).
    for (const point of breakpointsRef.current.points) {
      context.beginPath();
      context.arc(point.x, point.y, 8 / view.scale, 0, Math.PI * 2);
      context.fillStyle = point.id === selectedPointIdRef.current ? '#ffffff' : BREAKPOINT_COLOR;
      context.fill();
      context.lineWidth = 3 / view.scale;
      context.strokeStyle = '#ffffff';
      context.stroke();
    }
    */
    /* Hover delete cross overlay hidden — hoveredNodeRef is still tracked for hit-testing.
    const hovered = hoveredNodeRef.current;
    if (hovered) {
      const radius = 5 / view.scale;
      context.strokeStyle = '#ef4444';
      context.lineWidth = 2.5 / view.scale;
      context.beginPath();
      context.moveTo(hovered.x - radius, hovered.y - radius);
      context.lineTo(hovered.x + radius, hovered.y + radius);
      context.moveTo(hovered.x + radius, hovered.y - radius);
      context.lineTo(hovered.x - radius, hovered.y + radius);
      context.stroke();
    }
    */
  }, []);

  /**
   * Mask layer, screen-sized. Polygon mode fills vectors (smooth at any zoom); raster mode copies the
   * image-resolution tint with real pixels when zoomed in, so it never looks blurred. With `rect`
   * only that image rectangle is redrawn (a brush stroke), not the whole mask.
   */
  const renderMaskLayer = useCallback((rect: PolygonBounds | null) => {
    const layer = maskLayerRef.current;
    const tint = tintRef.current;
    const context = layer?.getContext('2d');
    if (!layer || !tint || !context) return;
    const ratio = pixelRatio();
    const view = viewRef.current;
    const display = displayRef.current;
    layer.style.display = display.showMask ? 'block' : 'none';
    layer.style.opacity = String(display.maskOpacity);
    if (!rect) {
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, layer.width, layer.height);
    }
    const visible = visibleImageRect(view, layer.width / ratio, layer.height / ratio, width, height);
    const area = rect ? {
      left: Math.max(visible.left, Math.floor(rect.left) - 1), top: Math.max(visible.top, Math.floor(rect.top) - 1),
      right: Math.min(visible.right, Math.ceil(rect.right) + 1), bottom: Math.min(visible.bottom, Math.ceil(rect.bottom) + 1),
    } : visible;
    if (area.right <= area.left || area.bottom <= area.top) return;
    const areaWidth = area.right - area.left;
    const areaHeight = area.bottom - area.top;
    context.setTransform(ratio * view.scale, 0, 0, ratio * view.scale, ratio * view.x, ratio * view.y);
    context.save();
    context.beginPath();
    context.rect(area.left, area.top, areaWidth, areaHeight);
    context.clip();
    if (rect) context.clearRect(area.left, area.top, areaWidth, areaHeight);
    if (polygonModeRef.current && vectorRevisionRef.current === maskRevisionRef.current) {
      for (const polygon of polygonsRef.current) {
        if (polygon.nodes.length < 3) continue;
        const bounds = polygonBounds(polygon);
        if (bounds.right < area.left || bounds.left > area.right || bounds.bottom < area.top || bounds.top > area.bottom) continue;
        context.fillStyle = polygon.meta?.locked ? '#fff' : overlayColor(polygon.label, display.colorMode);
        context.fill(polygonPathAt(polygon, view.scale), 'evenodd');
      }
    } else {
      context.imageSmoothingEnabled = view.scale < 1;
      context.drawImage(tint, area.left, area.top, areaWidth, areaHeight, area.left, area.top, areaWidth, areaHeight);
    }
    context.restore();
  }, [height, width]);

  /**
   * Image-space box containing everything the outline layer draws for `polygon` at `scale`: the
   * outline (≤ 3 px), node handles (≤ 4.25 px + stroke) and, for a selected polygon, its label tag.
   */
  const vectorExtent = useCallback((polygon: AnnotationPolygon, scale: number): PolygonBounds => {
    const bounds = polygonBounds(polygon);
    const pad = 8 / scale;
    const extent = { left: bounds.left - pad, top: bounds.top - pad, right: bounds.right + pad, bottom: bounds.bottom + pad };
    if (polygon.label && selectedPolygonIdsRef.current.has(polygon.id)) {
      const tagTop = Math.max(0, bounds.top - 29 / scale);
      extent.top = Math.min(extent.top, tagTop - pad);
      extent.bottom = Math.max(extent.bottom, tagTop + 23 / scale + pad);
      extent.right = Math.max(extent.right, bounds.left + 260 / scale);
    }
    return extent;
  }, []);

  /**
   * Outlines, labels and node handles in screen space; redrawn on content change or when a zoom settles.
   * With `rect` (image space, e.g. a node drag) only that dirty rectangle — snapped outward to device
   * pixels — is replaced: polygons whose extent touches it are drawn into a back buffer and the
   * rectangle is copied over 1:1, identical to a full redraw (checked by scripts/canvas-browser-check.mjs).
   */
  const renderVectorLayer = useCallback((rect: PolygonBounds | null = null) => {
    const layer = vectorLayerRef.current;
    const layerContext = layer?.getContext('2d');
    if (!layer || !layerContext) return;
    const ratio = pixelRatio();
    const view = viewRef.current;
    layerContext.setTransform(1, 0, 0, 1, 0, 0);
    let context = layerContext;
    // Dirty rectangle in device pixels, and the same area in image space (`clip`).
    let device: PolygonBounds | null = null;
    let clip: PolygonBounds | null = null;
    if (rect) {
      const left = Math.max(0, Math.floor((rect.left * view.scale + view.x) * ratio));
      const top = Math.max(0, Math.floor((rect.top * view.scale + view.y) * ratio));
      const right = Math.min(layer.width, Math.ceil((rect.right * view.scale + view.x) * ratio));
      const bottom = Math.min(layer.height, Math.ceil((rect.bottom * view.scale + view.y) * ratio));
      if (right <= left || bottom <= top) return;
      // The touched polygons are drawn unclipped into a back buffer and only the rectangle is copied
      // back 1:1, so each pixel in it is rasterized exactly as in a full redraw (a clip() would
      // antialias strokes crossing its edge slightly differently).
      let buffer = vectorBufferRef.current;
      if (!buffer) { buffer = document.createElement('canvas'); vectorBufferRef.current = buffer; }
      if (buffer.width !== layer.width) buffer.width = layer.width;
      if (buffer.height !== layer.height) buffer.height = layer.height;
      const bufferContext = buffer.getContext('2d');
      if (!bufferContext) return;
      context = bufferContext;
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(left, top, right - left, bottom - top);
      device = { left, top, right, bottom };
      clip = {
        left: (left / ratio - view.x) / view.scale, top: (top / ratio - view.y) / view.scale,
        right: (right / ratio - view.x) / view.scale, bottom: (bottom / ratio - view.y) / view.scale,
      };
    } else {
      layerContext.clearRect(0, 0, layer.width, layer.height);
    }
    const copyBack = () => {
      if (!device) return;
      const width = device.right - device.left;
      const height = device.bottom - device.top;
      layerContext.setTransform(1, 0, 0, 1, 0, 0);
      layerContext.imageSmoothingEnabled = false;
      layerContext.clearRect(device.left, device.top, width, height);
      layerContext.drawImage(context.canvas, device.left, device.top, width, height, device.left, device.top, width, height);
    };
    if (!polygonModeRef.current || vectorRevisionRef.current !== maskRevisionRef.current) {
      copyBack();
      return;
    }
    // Handles near the rectangle edge share the 8 px de-dup grid with nodes just outside it: cull 16 px wider.
    const viewportPadding = (clip ? 16 : 20) / view.scale;
    const viewportBounds = clip ? {
      left: clip.left - viewportPadding, right: clip.right + viewportPadding,
      top: clip.top - viewportPadding, bottom: clip.bottom + viewportPadding,
    } : {
      left: -view.x / view.scale - viewportPadding,
      right: (layer.width / ratio - view.x) / view.scale + viewportPadding,
      top: -view.y / view.scale - viewportPadding,
      bottom: (layer.height / ratio - view.y) / view.scale + viewportPadding,
    };
    context.setTransform(ratio * view.scale, 0, 0, ratio * view.scale, ratio * view.x, ratio * view.y);
    const display = displayRef.current;
    // Viền đậm nhạt theo thanh độ mờ như phần tô (người dùng xác nhận 2026-11-05); node và nhãn của polygon
    // đang chọn vẫn rõ để còn chỉnh được khi kéo độ mờ xuống thấp.
    const outlineAlpha = Math.min(1, Math.max(0, display.maskOpacity));
    // Lớp phủ luôn tô theo label: cùng label cùng màu (người dùng xác nhận 2026-11-06, chế độ duy nhất ở editor).
    // Trang duyệt có thể đổi bảng màu (`colorMode`), vẫn giữ cùng label cùng màu.
    const outlineColor = (polygon: AnnotationPolygon) => overlayColor(polygon.label, display.colorMode);
    const minimumSize = 1.5 / view.scale;
    const dotsByColor = new Map<string, Path2D>();
    const lockedPolygons: AnnotationPolygon[] = [];
    const selectedPolygons: AnnotationPolygon[] = [];
    context.globalAlpha = outlineAlpha;
    context.lineWidth = 1.5 / view.scale;
    context.strokeStyle = POLYGON_STROKE;
    let currentStroke = POLYGON_STROKE;
    // Gợi ý neo (người dùng yêu cầu 2026-11-12): ở P/Paint, và khi đang kéo node trong Select, hiện đỉnh của các
    // polygon khác trong khung nhìn để biết đưa chuột tới đâu. Bỏ qua polygon quá nhỏ trên màn hình.
    const showAnchorHints = isDraftTool(toolRef.current) || (toolRef.current === 'select' && pointerRef.current?.mode === 'nodes');
    const hintPolygons: AnnotationPolygon[] = [];
    for (const polygon of polygonsRef.current) {
      if (polygon.nodes.length < 2) continue;
      const bounds = polygonBounds(polygon);
      const reach = clip ? vectorExtent(polygon, view.scale) : bounds;
      if (reach.right < viewportBounds.left || reach.left > viewportBounds.right
          || reach.bottom < viewportBounds.top || reach.top > viewportBounds.bottom) continue;
      if (selectedPolygonIdsRef.current.has(polygon.id)) { selectedPolygons.push(polygon); continue; }
      if (showAnchorHints && Math.max(bounds.right - bounds.left, bounds.bottom - bounds.top) * view.scale >= ANCHOR_HINT_MIN_SCREEN_SIZE) {
        hintPolygons.push(polygon);
      }
      if (polygon.meta?.locked) { lockedPolygons.push(polygon); continue; }
      const color = outlineColor(polygon);
      // Regions smaller than a screen pixel at this zoom: one dot instead of a path.
      if (bounds.right - bounds.left < minimumSize && bounds.bottom - bounds.top < minimumSize) {
        let dots = dotsByColor.get(color);
        if (!dots) { dots = new Path2D(); dotsByColor.set(color, dots); }
        dots.rect(bounds.left, bounds.top, minimumSize, minimumSize);
        continue;
      }
      if (color !== currentStroke) { context.strokeStyle = color; currentStroke = color; }
      context.stroke(polygonPathAt(polygon, view.scale));
    }
    for (const [color, dots] of dotsByColor) {
      context.fillStyle = color;
      context.fill(dots);
    }
    context.strokeStyle = '#667085';
    for (const polygon of lockedPolygons) context.stroke(polygonPathAt(polygon, view.scale));
    if (hintPolygons.length) {
      // Chấm rỗng nhỏ, viền theo màu label (mask khóa: xám), khác handle tím của polygon đang chọn.
      const occupied = new Set<number>();
      const hintsByColor = new Map<string, Path2D>();
      const radius = ANCHOR_HINT_RADIUS / view.scale;
      for (const polygon of hintPolygons) {
        const color = polygon.meta?.locked ? '#98a2b3' : outlineColor(polygon);
        let path = hintsByColor.get(color);
        if (!path) { path = new Path2D(); hintsByColor.set(color, path); }
        for (const ring of polygonRings(polygon)) addGridDots(path, ring, radius, view, viewportBounds, occupied);
      }
      context.globalAlpha = 1;
      context.lineWidth = 1.25 / view.scale;
      for (const [color, path] of hintsByColor) {
        context.fillStyle = '#ffffff';
        context.fill(path);
        context.strokeStyle = color;
        context.stroke(path);
      }
    }
    for (const polygon of selectedPolygons) {
      const locked = polygon.meta?.locked === true;
      context.globalAlpha = outlineAlpha;
      context.lineWidth = 3 / view.scale;
      context.strokeStyle = locked ? '#667085' : '#6d4ef2';
      context.stroke(polygonPathAt(polygon, view.scale));
      context.globalAlpha = 1;
      if (polygon.label) {
        const bounds = polygonBounds(polygon);
        const anchorX = bounds.left;
        const anchorY = bounds.top;
        const fontSize = 12 / view.scale;
        const paddingX = 7 / view.scale;
        const tagHeight = 23 / view.scale;
        const labelText = polygon.label;
        const text = labelText.length > 28 ? `${labelText.slice(0, 27)}…` : labelText;
        context.font = `700 ${fontSize}px ui-sans-serif, system-ui, sans-serif`;
        const iconWidth = locked ? 18 / view.scale : 0;
        const tagWidth = context.measureText(text).width + paddingX * 2 + iconWidth;
        const tagY = Math.max(0, anchorY - tagHeight - 6 / view.scale);
        context.fillStyle = '#ffffff';
        context.fillRect(anchorX, tagY, tagWidth, tagHeight);
        context.fillStyle = '#344054';
        context.textBaseline = 'middle';
        if (locked) {
          context.save();
          context.translate(anchorX + paddingX, tagY + (tagHeight - 14 / view.scale) / 2);
          context.scale(1 / view.scale, 1 / view.scale);
          context.strokeStyle = '#667085';
          context.lineWidth = 1.5;
          context.lineJoin = 'round';
          context.lineCap = 'round';
          context.beginPath();
          context.roundRect(1.5, 6, 11, 7.5, 1.5);
          context.stroke();
          context.beginPath();
          context.moveTo(4, 6);
          context.lineTo(4, 4);
          context.arc(7, 4, 3, Math.PI, 0);
          context.lineTo(10, 6);
          context.stroke();
          context.restore();
        }
        context.fillText(text, anchorX + paddingX + iconWidth, tagY + tagHeight / 2);
      }
      if (toolRef.current === 'select' || isDraftTool(toolRef.current) || toolRef.current === 'anchor') {
        // Screen-space grid: retain exact vertices for editing, avoid overdraw of overlapping handles.
        // All handles of one style go into a single path, so thousands of nodes cost two draw calls.
        // Node đang chọn luôn được vẽ và giữ ô lưới trước, node thường trong cùng ô bị bỏ.
        const occupied = new Set<number>();
        const normalHandles = new Path2D();
        const activeHandles = new Path2D();
        const isSelectedNode = (node: PolygonNode) => selectedNodeIdsRef.current.has(node.id);
        const visibleNode = (node: PolygonNode) => toolRef.current !== 'anchor' || Boolean(node.isAnchor);
        for (const ring of polygonRings(polygon)) {
          addGridDots(activeHandles, ring, 4.25 / view.scale, view, viewportBounds, occupied,
            (node) => visibleNode(node) && isSelectedNode(node), () => true);
        }
        for (const ring of polygonRings(polygon)) {
          addGridDots(normalHandles, ring, 2.75 / view.scale, view, viewportBounds, occupied,
            (node) => visibleNode(node) && !isSelectedNode(node));
        }
        context.lineWidth = 1.5 / view.scale;
        context.fillStyle = locked ? '#eaecf0' : '#cfc4ff';
        context.fill(normalHandles);
        context.strokeStyle = locked ? '#98a2b3' : '#7c5cfa';
        context.stroke(normalHandles);
        context.fillStyle = locked ? '#eaecf0' : '#ffffff';
        context.fill(activeHandles);
        context.strokeStyle = locked ? '#98a2b3' : '#6d4ef2';
        context.stroke(activeHandles);
      }
    }
    context.globalAlpha = 1;
    copyBack();
  }, [vectorExtent]);

  /** Moves not-yet-redrawn layers from the view they were drawn at to the current view (GPU only). */
  /**
   * Thanh cuộn tự vẽ (người dùng yêu cầu bật lại 2026-11-05). Canvas dùng view ảo (`viewRef`) với các lớp cỡ
   * màn hình nên không dùng cuộn gốc của trình duyệt; thanh chỉ hiện khi ảnh (thêm lề 18 px) vượt khung, phần
   * đã kéo ra ngoài ảnh cũng được tính vào chiều dài cuộn. Gọi mỗi lần vẽ lại lớp ảnh (mọi thay đổi view).
   */
  const updateScrollbars = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const view = viewRef.current;
    const pad = 18;
    for (const axis of ['h', 'v'] as const) {
      const bar = axis === 'h' ? horizontalBarRef.current : verticalBarRef.current;
      const thumb = bar?.firstElementChild as HTMLElement | null | undefined;
      if (!bar || !thumb) continue;
      const size = axis === 'h' ? viewport.clientWidth : viewport.clientHeight;
      const offset = pad - (axis === 'h' ? view.x : view.y);
      const content = (axis === 'h' ? width : height) * view.scale + 2 * pad;
      const start = Math.min(0, offset);
      const total = Math.max(content, offset + size) - start;
      const visible = total > size + 1;
      if (bar.hidden === visible) bar.hidden = !visible;
      if (!visible) continue;
      const track = axis === 'h' ? bar.clientWidth : bar.clientHeight;
      const thumbSize = Math.min(track, Math.max(24, (track * size) / total));
      const position = (track - thumbSize) * ((offset - start) / Math.max(1, total - size));
      if (axis === 'h') {
        thumb.style.width = `${thumbSize}px`;
        thumb.style.transform = `translateX(${position}px)`;
      } else {
        thumb.style.height = `${thumbSize}px`;
        thumb.style.transform = `translateY(${position}px)`;
      }
      scrollMetricsRef.current[axis] = { total, size, track, thumb: thumbSize, start };
    }
  }, [height, width]);

  const applyLayerTransforms = useCallback(() => {
    const view = viewRef.current;
    const layers = layerViewRef.current;
    for (const [layer, drawnAt] of [[maskLayerRef.current, layers.mask], [vectorLayerRef.current, layers.vectors]] as const) {
      if (!layer) continue;
      // A promoted compositor layer costs GPU memory; only keep it while a zoom/pan is in progress.
      if (!drawnAt || sameView(drawnAt, view)) { layer.style.transform = ''; layer.style.willChange = ''; continue; }
      const factor = view.scale / drawnAt.scale;
      layer.style.willChange = 'transform';
      layer.style.transform = `matrix(${factor},0,0,${factor},${view.x - factor * drawnAt.x},${view.y - factor * drawnAt.y})`;
    }
  }, []);

  const scheduleFrame = useCallback(() => {
    if (renderFrameRef.current !== null) return;
    renderFrameRef.current = window.requestAnimationFrame(() => {
      renderFrameRef.current = null;
      const dirty = dirtyRef.current;
      if (dirty.stage) {
        const stage = renderNow();
        if (stage !== 'skipped') dirty.stage = false;
        updateScrollbars();
        // Resizing a canvas clears it: every layer must be drawn again.
        if (stage === 'resized') { dirty.draft = true; dirty.mask = true; dirty.maskRect = null; dirty.vectors = true; dirty.vectorsRect = null; }
      }
      if (!readyRef.current) return;
      const view = { ...viewRef.current };
      const layers = layerViewRef.current;
      if (dirty.mask) {
        // A partial redraw is only valid when the layer is still aligned with the current view.
        renderMaskLayer(dirty.maskRect && layers.mask && sameView(layers.mask, view) ? dirty.maskRect : null);
        layers.mask = view;
        dirty.mask = false;
        dirty.maskRect = null;
      }
      if (dirty.vectors) {
        // Same rule as the mask: a partial redraw needs the layer aligned with the current view.
        renderVectorLayer(dirty.vectorsRect && layers.vectors && sameView(layers.vectors, view) ? dirty.vectorsRect : null);
        layers.vectors = view;
        dirty.vectors = false;
        dirty.vectorsRect = null;
      }
      if (dirty.draft) {
        renderDraftLayer();
        dirty.draft = false;
      }
      applyLayerTransforms();
      // While points of a new polygon are being placed, undo/redo only step through those points.
      const state = draftRef.current.historyState(historyUndoRef.current.length, historyRedoRef.current.length);
      const key = JSON.stringify(state);
      if (key !== lastHistoryRef.current) {
        lastHistoryRef.current = key;
        onHistoryChange?.(state);
      }
      if (onPaintDraftChange) {
        const active = toolRef.current === 'brush' && paintModeRef.current === 'subtract';
        const nodes = active ? draftRef.current.nodes : [];
        const last = nodes.length >= 2 ? nodes[nodes.length - 1] : null;
        let endOnBoundary = false;
        if (last) {
          if (endReachCacheRef.current?.id !== last.id) {
            endReachCacheRef.current = { id: last.id, value: pointReachesBoundary(polygonsRef.current, last, 14 / viewRef.current.scale) };
          }
          endOnBoundary = endReachCacheRef.current.value;
        }
        const info: PaintDraftInfo = {
          active,
          points: nodes.length,
          startOnBoundary: nodes.length > 0,
          endOnBoundary,
          closingHover: active && isClosingHover(nodes, polygonCursorRef.current, 14 / viewRef.current.scale),
          startRejected: active && !nodes.length && subtractStartRejectedRef.current,
        };
        const infoKey = JSON.stringify(info);
        if (infoKey !== paintDraftKeyRef.current) {
          paintDraftKeyRef.current = infoKey;
          onPaintDraftChange(info);
        }
      }
    });
  }, [applyLayerTransforms, onHistoryChange, onPaintDraftChange, renderDraftLayer, renderMaskLayer, renderNow, renderVectorLayer, updateScrollbars]);

  /** Content changed (polygons, selection, draft, tool): redraw outlines and the draft layer, not the photo. */
  const render = useCallback(() => {
    dirtyRef.current.vectors = true;
    dirtyRef.current.vectorsRect = null;
    dirtyRef.current.draft = true;
    scheduleFrame();
  }, [scheduleFrame]);

  /** Only the outlines inside `rect` (image space) changed, e.g. the polygons under a node drag. */
  const invalidateVectors = useCallback((rect: PolygonBounds) => {
    const dirty = dirtyRef.current;
    if (!dirty.vectors) {
      dirty.vectorsRect = { ...rect };
    } else if (dirty.vectorsRect) {
      dirty.vectorsRect = {
        left: Math.min(dirty.vectorsRect.left, rect.left), top: Math.min(dirty.vectorsRect.top, rect.top),
        right: Math.max(dirty.vectorsRect.right, rect.right), bottom: Math.max(dirty.vectorsRect.bottom, rect.bottom),
      };
    }
    // else: a full redraw is already pending.
    dirty.vectors = true;
    scheduleFrame();
  }, [scheduleFrame]);

  /** Only the draft preview or the marquee moved. */
  const renderDraft = useCallback(() => {
    dirtyRef.current.draft = true;
    scheduleFrame();
  }, [scheduleFrame]);

  /**
   * View changed (zoom/pan): redraw the photo and draft now, move the mask/vector layers on the GPU,
   * and redraw those sharp once the gesture settles.
   */
  /** Báo khung nhìn cho minimap ở sidebar (người dùng xác nhận 2026-11-16). */
  const notifyView = useCallback(() => {
    const stage = stageRef.current;
    if (!stage || !onViewChange) return;
    const rect = stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const view = viewRef.current;
    onViewChange({ x: view.x, y: view.y, scale: view.scale, viewportWidth: rect.width, viewportHeight: rect.height });
  }, [onViewChange]);

  const renderView = useCallback(() => {
    dirtyRef.current.stage = true;
    dirtyRef.current.draft = true;
    notifyView();
    scheduleFrame();
    if (settleTimerRef.current !== null) window.clearTimeout(settleTimerRef.current);
    settleTimerRef.current = window.setTimeout(() => {
      settleTimerRef.current = null;
      const dirty = dirtyRef.current;
      dirty.mask = true;
      dirty.maskRect = null;
      dirty.vectors = true;
      dirty.vectorsRect = null;
      scheduleFrame();
    }, 120);
  }, [notifyView, scheduleFrame]);

  /** Mask content changed; with `rect` only that image rectangle of the mask layer is redrawn. */
  const invalidateMask = useCallback((rect?: PolygonBounds) => {
    const dirty = dirtyRef.current;
    if (!rect || (dirty.mask && !dirty.maskRect)) {
      dirty.maskRect = null;
    } else if (!dirty.mask) {
      dirty.maskRect = { ...rect };
    } else if (dirty.maskRect) {
      dirty.maskRect = {
        left: Math.min(dirty.maskRect.left, rect.left), top: Math.min(dirty.maskRect.top, rect.top),
        right: Math.max(dirty.maskRect.right, rect.right), bottom: Math.max(dirty.maskRect.bottom, rect.bottom),
      };
    }
    dirty.mask = true;
    scheduleFrame();
  }, [scheduleFrame]);

  const invalidateAll = useCallback(() => {
    dirtyRef.current = { stage: true, draft: true, mask: true, maskRect: null, vectors: true, vectorsRect: null };
    scheduleFrame();
  }, [scheduleFrame]);

  useEffect(() => () => {
    if (renderFrameRef.current !== null) window.cancelAnimationFrame(renderFrameRef.current);
    // StrictMode (dev) remounts with the same refs; a stale id would make render() skip forever.
    renderFrameRef.current = null;
  }, []);

  useEffect(() => {
    // Đổi sang công cụ khác ngoài Pan thì hủy bản nháp; P và Paint không dùng chung bản nháp của nhau.
    if (tool !== 'pan' && tool !== draftToolRef.current && draftRef.current.editing) {
      draftRef.current.clear();
      draftAutofillRef.current = null;
      polygonHoverRef.current = null;
    }
    if (!isDraftTool(tool)) snapTargetRef.current = null;
    hoveredNodeRef.current = null;
    toolRef.current = tool;
    render();
  }, [render, tool]);

  useEffect(() => {
    // Đổi +/− giữ bản nháp, chỉ vẽ lại màu bản nháp.
    paintModeRef.current = paintMode;
    dirtyRef.current.draft = true;
    scheduleFrame();
  }, [paintMode, scheduleFrame]);

  useEffect(() => {
    const previous = displayRef.current;
    magnetRef.current = magnet;
    displayRef.current = { showMask, maskOpacity, colorMode };
    // Mask visibility and opacity are layer styles: no mask redraw needed.
    const layer = maskLayerRef.current;
    if (layer) {
      layer.style.display = showMask ? 'block' : 'none';
      layer.style.opacity = String(maskOpacity);
    }
    // Outlines take the opacity per stroke (handles stay opaque): redraw the vector layer, never the photo
    // (EDITOR_RENDERING §6).
    const dirty = dirtyRef.current;
    if (previous.maskOpacity !== maskOpacity) {
      dirty.vectors = true;
      dirty.vectorsRect = null;
      scheduleFrame();
    }
    // Bảng màu đổi (trang duyệt): tô lại phần fill và viền, không vẽ lại ảnh.
    if (previous.colorMode !== colorMode) {
      dirty.mask = true;
      dirty.maskRect = null;
      dirty.vectors = true;
      dirty.vectorsRect = null;
      scheduleFrame();
    }
  }, [colorMode, magnet, maskOpacity, scheduleFrame, showMask]);

  const rebuildTint = useCallback((source: HTMLCanvasElement, target: HTMLCanvasElement, color: string) => {
    const context = target.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, target.width, target.height);
    context.drawImage(source, 0, 0);
    context.globalCompositeOperation = 'source-in';
    context.fillStyle = color;
    context.fillRect(0, 0, target.width, target.height);
    context.globalCompositeOperation = 'source-over';
  }, []);

  const rebuildPolygonTint = useCallback((polygons: AnnotationPolygon[]) => {
    const target = tintRef.current;
    const context = target?.getContext('2d');
    if (!target || !context) return;
    // Native antialiased fill (cached Path2D) instead of a per-pixel JS loop: smooth edges and
    // no full-image ImageData. The binary export raster is rebuilt lazily by ensureMaskRaster.
    context.clearRect(0, 0, target.width, target.height);
    for (const polygon of polygons) {
      if (polygon.nodes.length < 3) continue;
      const path = polygonPath(polygon);
      context.fillStyle = polygon.meta?.locked ? '#fff' : POLYGON_FILL;
      context.fill(path, 'evenodd');
    }
    pendingMaskPolygonsRef.current = polygons;
    workerSyncedRef.current = false;
    invalidateMask();
  }, [invalidateMask]);

  /**
   * Image pyramid of the photo, one halving per idle slice (each level drawn from the previous one, which
   * averages like a box filter). The stage switches to a level as soon as it exists; until then, and
   * when zoomed in, it draws the full photo.
   */
  const buildPhotoPyramid = useCallback((image: HTMLImageElement | HTMLCanvasElement) => {
    const build = ++pyramidBuildRef.current;
    const sizes = photoPyramidSizes(width, height);
    const levels: Array<HTMLImageElement | HTMLCanvasElement> = [image];
    photoLevelsRef.current = levels.slice();
    pyramidSourceRef.current = image;
    const next = () => {
      const size = sizes[levels.length - 1];
      if (!size || !aliveRef.current || pyramidBuildRef.current !== build || pyramidSourceRef.current !== image) return;
      const canvas = document.createElement('canvas');
      canvas.width = size.width;
      canvas.height = size.height;
      const context = canvas.getContext('2d');
      if (!context) return;
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(levels[levels.length - 1], 0, 0, size.width, size.height);
      levels.push(canvas);
      photoLevelsRef.current = levels.slice();
      dirtyRef.current.stage = true;
      scheduleFrame();
      whenIdle(next);
    };
    whenIdle(next);
  }, [height, scheduleFrame, width]);

  /**
   * LÀM RÕ BIÊN bằng unsharp mask (người dùng xác nhận 2026-11-16): out = ảnh + strength × (ảnh − bản làm mờ 2 px).
   * Tính MỘT LẦN trên ảnh nguồn khi đổi giá trị (~60 ms với ảnh 2 Mpx, có debounce) rồi thay nguồn vẽ của lớp
   * stage + pyramid — không tính lại theo frame nên pan/zoom không lag. Chỉ đổi hiển thị, không đụng mask/export.
   */
  const applyEdgeEnhance = useCallback((strength: number) => {
    const image = imageRef.current;
    if (!image) return;
    if (strength <= 0) {
      if (!enhancedPhotoRef.current) return;
      enhancedPhotoRef.current = null;
      buildPhotoPyramid(image);
      dirtyRef.current.stage = true;
      scheduleFrame();
      return;
    }
    const blurCanvas = document.createElement('canvas');
    blurCanvas.width = width;
    blurCanvas.height = height;
    const blurContext = blurCanvas.getContext('2d', { willReadFrequently: true });
    const output = document.createElement('canvas');
    output.width = width;
    output.height = height;
    const outputContext = output.getContext('2d', { willReadFrequently: true });
    if (!blurContext || !outputContext) return;
    blurContext.filter = 'blur(2px)';
    blurContext.drawImage(image, 0, 0, width, height);
    outputContext.drawImage(image, 0, 0, width, height);
    const sharp = outputContext.getImageData(0, 0, width, height);
    const blurred = blurContext.getImageData(0, 0, width, height);
    const source = sharp.data;
    const soft = blurred.data;
    const amount = strength * 2;
    for (let index = 0; index < source.length; index += 4) {
      source[index] += (source[index] - soft[index]) * amount;
      source[index + 1] += (source[index + 1] - soft[index + 1]) * amount;
      source[index + 2] += (source[index + 2] - soft[index + 2]) * amount;
    }
    outputContext.putImageData(sharp, 0, 0);
    enhancedPhotoRef.current = output;
    buildPhotoPyramid(output);
    dirtyRef.current.stage = true;
    scheduleFrame();
  }, [buildPhotoPyramid, height, scheduleFrame, width]);
  const edgeStrengthRef = useRef(edgeStrength);
  const applyEdgeEnhanceRef = useRef(applyEdgeEnhance);
  applyEdgeEnhanceRef.current = applyEdgeEnhance;

  // Độ sáng: CSS filter trên RIÊNG lớp stage (ảnh), composite trên GPU — mask/viền/điểm không đổi màu.
  useEffect(() => {
    const stage = stageRef.current;
    if (stage) stage.style.filter = brightness !== 1 ? `brightness(${brightness})` : '';
  }, [brightness]);

  useEffect(() => {
    edgeStrengthRef.current = edgeStrength;
    const timer = window.setTimeout(() => applyEdgeEnhanceRef.current(edgeStrengthRef.current), 200);
    return () => window.clearTimeout(timer);
  }, [edgeStrength]);


  /**
   * GPU-backed canvases lose their pixels on a GPU reset or under memory pressure. The layers are only
   * redrawn where something changed, so without this the screen would show just the next brush stroke.
   * The binary mask lives on a CPU canvas (willReadFrequently) and survives: rebuild the tint from it.
   */
  const repaintAfterContextLoss = useCallback(() => {
    const tint = tintRef.current;
    const mask = maskRef.current;
    const tintContext = tint?.getContext('2d');
    if (tint && mask && tintContext && !tintContext.isContextLost()) {
      const polygons = pendingMaskPolygonsRef.current;
      if (polygons) {
        tintContext.clearRect(0, 0, tint.width, tint.height);
        for (const polygon of polygons) {
          if (polygon.nodes.length >= 3) {
            tintContext.fillStyle = polygon.meta?.locked ? '#fff' : POLYGON_FILL;
            tintContext.fill(polygonPath(polygon), 'evenodd');
          }
        }
      } else {
        rebuildTint(mask, tint, POLYGON_FILL);
      }
    }
    // Pyramid levels are GPU canvases too.
    const photoSource = enhancedPhotoRef.current ?? imageRef.current;
    if (photoSource) buildPhotoPyramid(photoSource);
    invalidateAll();
  }, [buildPhotoPyramid, invalidateAll, rebuildTint]);
  const contextRestoreRef = useRef(repaintAfterContextLoss);
  contextRestoreRef.current = repaintAfterContextLoss;

  useEffect(() => {
    const canvases = [stageRef, maskLayerRef, vectorLayerRef, draftLayerRef]
      .flatMap((canvasRef) => canvasRef.current ? [canvasRef.current] : []);
    const onRestored = () => contextRestoreRef.current();
    for (const canvas of canvases) canvas.addEventListener('contextrestored', onRestored);
    return () => { for (const canvas of canvases) canvas.removeEventListener('contextrestored', onRestored); };
  }, []);

  const requestLatestVector = useCallback((): Promise<void> => {
    const revision = maskRevisionRef.current;
    if (vectorRevisionRef.current === revision && vectorStatusRef.current === 'READY') return Promise.resolve();
    if (vectorizeTimerRef.current !== null) {
      window.clearTimeout(vectorizeTimerRef.current);
      vectorizeTimerRef.current = null;
    }
    const waiting = new Promise<void>((resolve) => {
      const waiters = vectorWaitersRef.current.get(revision) ?? [];
      waiters.push(resolve);
      vectorWaitersRef.current.set(revision, waiters);
    });
    if (vectorizingRevisionRef.current !== null) return waiting;
    vectorStatusRef.current = 'VECTORING';
    vectorCacheRef.current.status = 'VECTORING';
    vectorizingRevisionRef.current = revision;
    syncWorkerMask();
    brushWorkerRef.current?.postMessage({ type: 'VECTORIZE', revision, send: true } satisfies MaskWorkerRequest);
    return waiting;
  }, [syncWorkerMask]);

  const scheduleVectorization = useCallback((delay = 180) => {
    if (vectorizeTimerRef.current !== null) window.clearTimeout(vectorizeTimerRef.current);
    // Never downgrade polygons that already describe the current mask (e.g. just committed by the user):
    // a late worker result would otherwise re-trace them and merge touching polygons into one component.
    if (vectorsCurrent()) { vectorizeTimerRef.current = null; return; }
    vectorStatusRef.current = 'DIRTY';
    vectorCacheRef.current.status = 'DIRTY';
    vectorizeTimerRef.current = window.setTimeout(() => {
      vectorizeTimerRef.current = null;
      void requestLatestVector();
    }, delay);
  }, [requestLatestVector, vectorsCurrent]);
  scheduleVectorizationRef.current = scheduleVectorization;

  const handleWorkerMessage = useCallback((response: MaskWorkerResponse) => {
    if (!aliveRef.current) return;
    if (response.type === 'ERROR') {
      vectorStatusRef.current = 'DIRTY';
      vectorCacheRef.current.status = 'DIRTY';
      vectorizingRevisionRef.current = null;
      // Self-heal: the next attempt re-sends the full mask at the current revision.
      workerSyncedRef.current = false;
      // Nobody may wait forever on a failed vectorization; savers fall back to the raw operations.
      vectorWaitersRef.current.forEach((waiters) => waiters.forEach((resolve) => resolve()));
      vectorWaitersRef.current.clear();
      onMessage(response.message);
      if (response.revision !== maskRevisionRef.current && !vectorsCurrent()) scheduleVectorizationRef.current(0);
      return;
    }
    if (response.type === 'MASK_READY') {
      workerRasterRevisionRef.current = response.revision;
      return;
    }
    {
      vectorizingRevisionRef.current = null;
      // vectorSourceRef mirrors what the worker has sent (worker id -> adopted polygon). Deltas are applied
      // even for a stale revision, otherwise the next delta would no longer line up with the mirror.
      const added = unpackPolygons(response.added);
      if (response.full) {
        const adopted = preserveVectorIdentity(added, vectorCacheRef.current.polygons);
        vectorSourceRef.current = new Map(added.map((polygon, index) => [polygon.id, adopted[index]]));
      } else {
        const mirror = new Map(vectorSourceRef.current);
        const removed = response.removed.flatMap((id) => {
          const polygon = mirror.get(id);
          mirror.delete(id);
          return polygon ? [polygon] : [];
        });
        // Labels/ids only need matching against the components that were replaced.
        const adopted = preserveVectorIdentity(added, removed);
        added.forEach((polygon, index) => mirror.set(polygon.id, adopted[index]));
        vectorSourceRef.current = mirror;
      }
      const completedWaiters = vectorWaitersRef.current.get(response.revision) ?? [];
      vectorWaitersRef.current.delete(response.revision);
      if (response.revision !== maskRevisionRef.current) {
        // The mask changed meanwhile. Only re-trace when the current polygons are really out of date.
        if (!vectorsCurrent()) scheduleVectorizationRef.current(0);
        completedWaiters.forEach((resolve) => resolve());
        return;
      }
      if (pointerRef.current?.mode === 'nodes') {
        // Never swap polygons under a node drag; the drag's commit decides what happens next.
        completedWaiters.forEach((resolve) => resolve());
        return;
      }
      const polygons = [...vectorSourceRef.current.values()];
      polygonsRef.current = polygons;
      if (toolRef.current === 'select' || isDraftTool(toolRef.current)) polygonModeRef.current = true;
      vectorRevisionRef.current = response.revision;
      vectorStatusRef.current = 'READY';
      vectorCacheRef.current = { revision: response.revision, status: 'READY', polygons };
      notifyChange('MODIFIED', polygons);
      invalidateMask();
      render();
      completedWaiters.forEach((resolve) => resolve());
      if (process.env.NODE_ENV !== 'production') {
        console.debug('[raster-vectorize]', {
          maskRevision: maskRevisionRef.current,
          vectorRevision: response.revision,
          vectorizeDuration: response.duration,
          full: response.full,
          addedComponents: added.length,
          removedComponents: response.removed.length,
        });
      }
    }
  }, [invalidateMask, notifyChange, onMessage, render, vectorsCurrent]);
  workerMessageRef.current = handleWorkerMessage;

  /** One long-lived worker per canvas; its mask is (re)sent lazily by syncWorkerMask. */
  const createMaskWorker = useCallback(() => {
    brushWorkerRef.current?.terminate();
    const worker = new Worker(new URL('../lib/brush-worker.ts', import.meta.url), { type: 'module' });
    brushWorkerRef.current = worker;
    workerSyncedRef.current = false;
    worker.onmessage = (event: MessageEvent<MaskWorkerResponse>) => workerMessageRef.current(event.data);
    worker.onerror = () => {
      workerSyncedRef.current = false;
      vectorizingRevisionRef.current = null;
      workerMessageRef.current({ type: 'ERROR', revision: maskRevisionRef.current, message: 'Worker mask gặp lỗi. Raster mask vẫn được giữ nguyên.' });
    };
  }, []);

  const normalizeMask = useCallback((image: CanvasImageSource, target: HTMLCanvasElement) => {
    const context = target.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Canvas 2D không khả dụng.');
    context.clearRect(0, 0, target.width, target.height);
    context.imageSmoothingEnabled = false;
    context.drawImage(image, 0, 0, width, height);
    const data = context.getImageData(0, 0, width, height);
    normalizeMaskRgba(data.data);
    context.putImageData(data, 0, 0);
  }, [height, width]);

  /** Binary prediction raster for reset/accept, normalized on first use instead of on every load. */
  const ensurePrediction = useCallback(() => {
    if (predictionRef.current) return predictionRef.current;
    const image = predictionImageRef.current;
    if (!image) return null;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    normalizeMask(image, canvas);
    predictionRef.current = canvas;
    return canvas;
  }, [height, normalizeMask, width]);

  const fit = useCallback(() => {
    const viewport = viewportRef.current;
    const surface = surfaceRef.current;
    const stage = stageRef.current;
    if (!viewport || !surface || !stage) return;
    surface.style.width = '100%';
    surface.style.height = '100%';
    stage.style.width = '100%';
    stage.style.height = '100%';
    viewport.scrollLeft = 0;
    viewport.scrollTop = 0;
    const rect = { width: viewport.clientWidth, height: viewport.clientHeight };
    const scale = Math.max(0.05, Math.min((rect.width - 36) / width, (rect.height - 36) / height));
    viewRef.current = { scale, x: (rect.width - width * scale) / 2, y: (rect.height - height * scale) / 2 };
    onZoomChange?.(scale);
    notifyView();
    invalidateAll();
  }, [height, invalidateAll, notifyView, onZoomChange, width]);

  useEffect(() => {
    let cancelled = false;
    const loadImage = (url: string) => new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      // decode() finishes decoding off the main thread, so the first drawImage does not block on it.
      image.onload = () => { void image.decode().catch(() => undefined).then(() => resolve(image)); };
      image.onerror = () => reject(new Error(`Không tải được ảnh ${url}`));
      image.src = url;
    });
    const makeCanvas = () => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      return canvas;
    };
    void (async () => {
      const localUrl = localMaskBlob ? URL.createObjectURL(localMaskBlob) : undefined;
      try {
        // When POLYGON_SET is the last operation the polygons are the mask (rebuildPolygonTint below);
        // a stored raster would be decoded, normalized and then overwritten, so it is not loaded at all.
        const polygonMode = polygonModeRef.current;
        const savedMaskUrl = polygonMode ? undefined : localUrl || currentMaskUrl;
        const [image, prediction, savedMask] = await Promise.all([
          loadImage(imageUrl),
          loadImage(predictionUrl),
          // A missing stored mask (e.g. uploaded to another Blob store) must not take the whole
          // editor down: polygons still come from the annotation JSON, the raster falls back.
          savedMaskUrl ? loadImage(savedMaskUrl).catch(() => null) : Promise.resolve(null),
        ]);
        if (cancelled) return;
        if (savedMaskUrl && !savedMask) {
          onMessage('Không tải được mask đã lưu trên máy chủ. Đang hiển thị polygon/mask dự đoán thay thế.');
        }
        for (const asset of [image, prediction, savedMask]) {
          if (asset && (asset.naturalWidth !== width || asset.naturalHeight !== height)) {
            throw new Error('Ảnh/mask khác kích thước tọa độ đã lưu. Dừng tải để tránh kéo giãn và làm lệch polygon.');
          }
        }
        const maskCanvas = makeCanvas();
        // Image-resolution tint stays offscreen; the visible mask layer is screen-sized (sharp at any zoom).
        const tintCanvas = makeCanvas();
        tintRef.current = tintCanvas;
        tintCanvas.addEventListener('contextrestored', () => contextRestoreRef.current());
        predictionImageRef.current = prediction;
        predictionRef.current = null;
        if (polygonMode) {
          // CPU-backed from the first getContext call: brush patches read it back with getImageData.
          maskCanvas.getContext('2d', { willReadFrequently: true });
        } else {
          normalizeMask(savedMask ?? prediction, maskCanvas);
          rebuildTint(maskCanvas, tintCanvas, POLYGON_FILL);
        }
        imageRef.current = image;
        maskRef.current = maskCanvas;
        // Also for an empty POLYGON_SET: the edited raster must match what is shown (nothing), not the prediction.
        if (polygonMode) rebuildPolygonTint(polygonsRef.current);
        createMaskWorker();
        buildPhotoPyramid(image);
        if (edgeStrengthRef.current > 0) applyEdgeEnhanceRef.current(edgeStrengthRef.current);
        readyRef.current = true;
        fittedRef.current = true;
        fit();
        onReady();
      } catch (error) {
        onMessage((error as Error).message);
      } finally {
        if (localUrl) URL.revokeObjectURL(localUrl);
      }
    })();
    return () => { cancelled = true; };
  }, [buildPhotoPyramid, createMaskWorker, currentMaskUrl, fit, height, imageUrl, initialHumanAction, localMaskBlob, normalizeMask, notifyChange, onMessage, onReady, predictionUrl, rebuildPolygonTint, rebuildTint, width]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const observer = new ResizeObserver(() => fittedRef.current ? invalidateAll() : fit());
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [fit, invalidateAll]);

  const imagePoint = useCallback((event: React.MouseEvent<HTMLCanvasElement>): ImagePoint => {
    const rect = event.currentTarget.getBoundingClientRect();
    const view = viewRef.current;
    return {
      x: Math.max(0, Math.min(width, (event.clientX - rect.left - view.x) / view.scale)),
      y: Math.max(0, Math.min(height, (event.clientY - rect.top - view.y) / view.scale)),
    };
  }, [height, width]);

  const pushHistory = useCallback((entry: HistoryEntry) => {
    const stack = historyUndoRef.current;
    stack.push(entry);
    while (stack.length > HISTORY_LIMIT) stack.shift();
    historyRedoRef.current = [];
  }, []);

  /**
   * Polygon edits are only valid on polygons that describe the current mask. On a raster-only mask
   * (prediction PNG, reset, legacy brush annotation) they are still being traced: committing then would
   * replace the whole mask with stale or empty polygons, and undo would "restore" that empty state.
   */
  const commitPolygons = useCallback((next: AnnotationPolygon[], before: DocumentState = captureDocument()) => {
    if (!before.vectorsCurrent) {
      onMessage('Polygon đang được cập nhật theo mask vừa sửa. Hãy thử lại sau giây lát.');
      scheduleVectorizationRef.current(0);
      return false;
    }
    hoveredNodeRef.current = null;
    polygonsRef.current = next;
    polygonModeRef.current = true;
    operationsRef.current = polygonOperation(next);
    maskRevisionRef.current += 1;
    vectorRevisionRef.current = maskRevisionRef.current;
    vectorStatusRef.current = 'READY';
    vectorCacheRef.current = { revision: maskRevisionRef.current, status: 'READY', polygons: next };
    humanActionRef.current = 'MODIFIED';
    pushHistory({ kind: 'polygons', before, after: captureDocument() });
    rebuildPolygonTint(next);
    render();
    notifyChange('MODIFIED', next);
    notifySelection();
    return true;
  }, [captureDocument, notifyChange, notifySelection, onMessage, pushHistory, rebuildPolygonTint, render]);

  const commitDraft = useCallback((draft: PolygonNode[]) => {
    // Đường tự nối (Shift + chuột trái) đã được chèn vào bản nháp từ trước (người dùng xác nhận 2026-11-05):
    // hoàn tất chỉ khép polygon bằng đoạn thẳng như vẽ tay, không tự nối biên ngầm.
    let finalNodes: PolygonNode[] = draft.map((node) => ({ ...node, isAnchor: true }));

    if (finalNodes.length < 3) {
      onMessage('Đa giác cần ít nhất 3 node.');
      return false;
    }

    const nextPolygons = [...polygonsRef.current];

    for (const existing of nextPolygons) {
      const clipped = clipPolygonDifference(finalNodes, existing.nodes);
      if (clipped && clipped.length >= 3) {
        finalNodes = clipped;
      }
    }

    const created: AnnotationPolygon = {
      id: crypto.randomUUID(),
      label: nextLabel(polygonsRef.current, 'wart'),
      meta: { semantic: 'wart_flesh', source: 'human' },
      nodes: finalNodes,
    };
    draftRef.current.clear();
    draftAutofillRef.current = null;
    snapTargetRef.current = null;
    hoveredNodeRef.current = null;
    polygonHoverRef.current = null;
    enclosedPocketHoverRef.current = null;
    enclosedPocketCursorRef.current = null;
    selectedNodeIdsRef.current.clear();
    selectedPolygonIdsRef.current = new Set([created.id]);
    commitPolygons([...nextPolygons, created]);
    onPolygonComplete?.();
    return true;
  }, [commitPolygons, onMessage, onPolygonComplete]);

  /**
   * Paint (công cụ brush): polygon vừa vẽ được nối (+) vào hoặc trừ (−) khỏi mask bằng phép boolean polygon
   * (người dùng xác nhận 2026-11-12). Không ghi pixel, không vector hóa lại, nên mask khác không bị dính.
   * Lỗi thì giữ nguyên bản nháp để sửa tiếp; thành công thì ở lại Paint.
   */
  const commitPaintDraft = useCallback((draft: PolygonNode[], closed?: boolean) => {
    const subtracting = paintModeRef.current === 'subtract';
    const result = applyPolygonPaint(polygonsRef.current, draft, paintModeRef.current, {
      // Paint (−): mở = cắt, khép = trừ (2026-11-28). Đường cắt tách mọi mask nó nối được hai biên (AD4, 2026-12-01).
      ...(subtracting ? { closed: Boolean(closed) } : {}),
      selectedIds: selectedPolygonIdsRef.current,
      newRegion: { label: nextLabel(polygonsRef.current, 'wart'), meta: { semantic: 'wart_flesh', source: 'human' } },
      bounds: { width, height },
      pendingCuts: pendingCutsRef.current,
      tolerance: 14 / viewRef.current.scale,
    });
    if ('error' in result) {
      onMessage(result.error);
      render();
      return false;
    }
    draftRef.current.clear();
    draftAutofillRef.current = null;
    snapTargetRef.current = null;
    hoveredNodeRef.current = null;
    polygonHoverRef.current = null;
    if (result.pendingCuts) pendingCutsRef.current = result.pendingCuts;
    // Đường cắt chưa chia được mask: polygon không đổi (không ID mới, không bước history), chỉ giữ đường chờ.
    if (result.polygons === polygonsRef.current) {
      onMessage(result.message);
      render();
      return true;
    }
    selectedNodeIdsRef.current.clear();
    selectedPolygonIdsRef.current = new Set(result.resultIds);
    if (!commitPolygons(result.polygons)) return false;
    onMessage(result.message);
    return true;
  }, [commitPolygons, height, onMessage, render, width]);

  const completePolygon = useCallback((options: { closed?: boolean } = {}) => {
    const draft = draftRef.current.nodes;
    // Paint (−) (người dùng xác nhận 2026-11-28, D4): đường MỞ bao nhiêu điểm cũng là đường cắt; KHÉP về điểm đầu = trừ.
    const subtracting = toolRef.current === 'brush' && paintModeRef.current === 'subtract';
    const closed = subtracting && Boolean(options.closed);
    if (subtracting ? draft.length < (closed ? 3 : 2) : draft.length < 3) {
      onMessage(subtracting
        ? (closed ? 'Cần ít nhất 3 điểm để khép kín và trừ.' : 'Đường cắt cần ít nhất 2 điểm.')
        : 'Đa giác cần ít nhất 3 node.');
      return false;
    }
    const commit = toolRef.current === 'brush' ? (nodes: PolygonNode[]) => commitPaintDraft(nodes, closed) : commitDraft;
    if (vectorsCurrent()) return commit(draft);
    // Existing mask is still being turned into polygons: keep the draft and add it as soon as they are ready.
    onMessage('Đang cập nhật polygon từ mask… polygon sẽ được áp dụng ngay khi xong.');
    void requestLatestVector().then(() => {
      if (!aliveRef.current || draftRef.current.nodes !== draft) return;
      if (vectorsCurrent()) commit(draft);
      else onMessage('Chưa cập nhật được polygon từ mask. Hãy bấm hoàn tất lại.');
    });
    return false;
  }, [commitDraft, commitPaintDraft, onMessage, requestLatestVector, vectorsCurrent]);

  /**
   * HÍT TỰ ĐỘNG (nút magnet trong lớp phủ, người dùng xác nhận 2026-11-16): tắt magnet thì mọi việc tự dính vào
   * điểm/biên mask đều tắt — magnet khi kéo node (V), neo khi chấm điểm (P/Paint) và vòng chỉ báo khi rê. Giữ Shift
   * (neo + tự hoàn thiện) và công cụ Neo (A) vẫn hít, vì khi đó người dùng chủ động yêu cầu.
   */
  const autoSnapTarget = (point: ImagePoint, tolerance: number): AnchorTarget | null => (
    magnetRef.current ? findAnchorTarget(polygonsRef.current, point, tolerance) : null
  );

  /**
   * Xem trước tự hoàn thiện khi giữ Shift (người dùng xác nhận 2026-11-06, lõi sửa 2026-11-12): con trỏ trong (hoặc
   * sát) mask kế bên thì hiện đường bám biên tự do từ điểm vừa chấm tới điểm biên gần con trỏ nhất của mask đó.
   */
  const autoAnchorPreview = useCallback((shift: boolean) => {
    const cursor = polygonCursorRef.current;
    if (!shift || !cursor || !draftRef.current.nodes.length) return null;
    return explainAutoAnchorPath(polygonsRef.current, cursor, draftRef.current.nodes, 14 / viewRef.current.scale).result;
  }, []);

  /**
   * TỰ HOÀN THIỆN = CHÈN ĐIỂM, KHÔNG HOÀN TẤT (người dùng xác nhận 2026-11-16): nhấn Shift (hoặc Shift + nhấp)
   * khi đang vẽ chèn ngay các điểm bám biên tự do từ điểm vừa chấm tới mask dưới con trỏ vào BẢN NHÁP. Bản nháp
   * vẫn ở trạng thái vẽ: Ctrl+Z gỡ từng điểm, chỉ nhấp đúp lên một điểm (hoặc Enter/nút) mới hoàn tất mask.
   * Nhấn Shift lần nữa không tạo điểm trùng: điểm cuối đã nằm ở đích nên lõi trả NO_ROUTE và bản nháp giữ nguyên.
   */
  const insertAutoComplete = useCallback((cursor: ImagePoint, options: { quiet?: boolean } = {}): boolean => {
    const draft = draftRef.current.nodes;
    if (!isDraftTool(toolRef.current) || !draft.length) return false;
    const { result: auto, failure } = explainAutoAnchorPath(polygonsRef.current, cursor, draft, 14 / viewRef.current.scale);
    draftAutofillRef.current = null;
    if (!auto) {
      if (!options.quiet) onMessage(COMPLETION_FAILURE_MESSAGES[failure ?? 'NO_TARGET']);
      render();
      return false;
    }
    // Điểm đích được NEO vào mask chứa nó (chèn đỉnh nếu rơi giữa cạnh), để biên mới trùng đỉnh với mask cũ.
    if (auto.anchor) {
      const anchored = applyAnchor(polygonsRef.current, auto.anchor);
      if (anchored.polygons !== polygonsRef.current) commitPolygons(anchored.polygons);
    }
    for (const node of auto.nodes) draftRef.current.add(node);
    onMessage(`Đã chèn ${auto.nodes.length} điểm bám theo biên. Vẽ tiếp, Ctrl+Z gỡ từng điểm; nhấp đúp lên một điểm hoặc Enter để hoàn tất.`);
    render();
    return true;
  }, [commitPolygons, onMessage, render]);

  const cancelCurrentPath = useCallback(() => {
    draftRef.current.clear();
    draftAutofillRef.current = null;
    snapTargetRef.current = null;
    anchorHoverRef.current = null;
    enclosedPocketHoverRef.current = null;
    enclosedPocketCursorRef.current = null;
    cutPathRef.current = [];
    hoveredNodeRef.current = null;
    polygonHoverRef.current = null;
    marqueeRef.current = null;
    render();
  }, [render]);

  const applyCut = useCallback(() => {
    const selectedPolygonId = [...selectedPolygonIdsRef.current][0];
    const target = polygonsRef.current.find((polygon) => polygon.id === selectedPolygonId);
    if (!target) {
      onMessage('Hãy chọn một đa giác trước khi cắt.');
      return false;
    }
    const result = resolvePolygonCut(polygonsRef.current, cutPathRef.current, target.id);
    if (!result.polygons) {
      onMessage(result.error || 'Không thể cắt đa giác.');
      return false;
    }
    const next = polygonsRef.current.flatMap((polygon) => polygon.id === target.id ? result.polygons! : [polygon]);
    cutPathRef.current = [];
    selectedNodeIdsRef.current.clear();
    selectedPolygonIdsRef.current = new Set(result.polygons.map((polygon) => polygon.id));
    commitPolygons(next);
    onMessage('Đã tách đa giác thành 2 vùng con. Có thể lặp lại Cut để chia tiếp.');
    return true;
  }, [commitPolygons, onMessage]);

  const deleteSelection = useCallback(() => {
    const selectedNodes = selectedNodeIdsRef.current;
    const selectedPolygons = selectedPolygonIdsRef.current;
    if (!selectedNodes.size && !selectedPolygons.size) return;
    const next = polygonsRef.current.flatMap((polygon) => {
      if (polygon.meta?.locked) return [polygon];
      if (!selectedNodes.size && selectedPolygons.has(polygon.id)) return [];
      const nodes = polygon.nodes.filter((node) => !selectedNodes.has(node.id));
      return nodes.length >= 3 ? [{ ...polygon, nodes, holes: polygon.holes?.map((ring) => ring.filter((node) => !selectedNodes.has(node.id))).filter((ring) => ring.length >= 3) }] : [];
    });
    selectedNodeIdsRef.current.clear();
    selectedPolygonIdsRef.current.clear();
    commitPolygons(next);
  }, [commitPolygons]);

  const selectAllPolygons = useCallback(() => {
    if (props.readOnly) return;
    if (!polygonsRef.current.length) {
      onMessage('Không có polygon nào để chọn.');
      return;
    }
    const polygonIds = new Set(polygonsRef.current.map((p) => p.id));
    selectedPolygonIdsRef.current = polygonIds;
    selectedNodeIdsRef.current.clear();
    notifySelection();
    render();
    onMessage(`Đã chọn tất cả (${polygonIds.size} polygon). Nhấn Delete để xóa.`);
  }, [notifySelection, onMessage, props.readOnly, render]);

  const clearAllPolygons = useCallback(() => {
    if (props.readOnly) return;
    selectedNodeIdsRef.current.clear();
    selectedPolygonIdsRef.current.clear();
    commitPolygons([]);
  }, [commitPolygons, props.readOnly]);

  const deleteSelectedPoint = useCallback(() => {
    const selectedPointId = selectedPointIdRef.current;
    if (!selectedPointId) return;
    const before = breakpointsRef.current.points.map((point) => ({ ...point }));
    const points = before.filter((point) => point.id !== selectedPointId);
    if (points.length === before.length) return;
    pointUndoRef.current.push(before);
    pointRedoRef.current = [];
    selectedPointIdRef.current = null;
    breakpointsRef.current = { state: points.length ? 'ANNOTATED' : 'NOT_ANNOTATED', points };
    render();
    notifyChange();
  }, [notifyChange, render]);

  const hitNode = useCallback((point: ImagePoint, onlyAnchors = false) => {
    const radius = 12 / viewRef.current.scale;
    for (let polygonIndex = polygonsRef.current.length - 1; polygonIndex >= 0; polygonIndex -= 1) {
      const polygon = polygonsRef.current[polygonIndex];
      if (!selectedPolygonIdsRef.current.has(polygon.id)) continue;
      const bounds = polygonBounds(polygon);
      if (point.x < bounds.left - radius || point.x > bounds.right + radius
          || point.y < bounds.top - radius || point.y > bounds.bottom + radius) continue;
      for (const ring of polygonRings(polygon)) {
        for (let nodeIndex = ring.length - 1; nodeIndex >= 0; nodeIndex -= 1) {
          const node = ring[nodeIndex];
          if (onlyAnchors && !node.isAnchor) continue;
          if (Math.hypot(node.x - point.x, node.y - point.y) <= radius) return { polygon, node, ring };
        }
      }
    }
    return null;
  }, []);

  const hitPolygon = useCallback((point: ImagePoint) => {
    for (let index = polygonsRef.current.length - 1; index >= 0; index -= 1) {
      if (pointInMask(point, polygonsRef.current[index])) return polygonsRef.current[index];
    }
    return null;
  }, []);

  const findClosestPolygonEdge = useCallback((point: ImagePoint, tolerance: number) => {
    let closest: { polygon: AnnotationPolygon; edgeIndex: number; point: ImagePoint; distance: number } | null = null;
    const selectedId = [...selectedPolygonIdsRef.current][0];
    const selectedPoly = selectedId ? polygonsRef.current.find((p) => p.id === selectedId) : null;
    if (selectedPoly && !selectedPoly.meta?.locked) {
      const edge = closestPolygonEdge({ ...selectedPoly, holes: undefined }, point);
      if (edge && edge.distance <= tolerance) {
        closest = { polygon: selectedPoly, ...edge };
      }
    }
    if (!closest) {
      for (let index = polygonsRef.current.length - 1; index >= 0; index -= 1) {
        const polygon = polygonsRef.current[index];
        if (polygon.meta?.locked) continue;
        const bounds = polygonBounds(polygon);
        if (point.x < bounds.left - tolerance || point.x > bounds.right + tolerance
            || point.y < bounds.top - tolerance || point.y > bounds.bottom + tolerance) continue;
        const edge = closestPolygonEdge({ ...polygon, holes: undefined }, point);
        if (edge && edge.distance <= tolerance && (!closest || edge.distance < closest.distance)) {
          closest = { polygon, ...edge };
        }
      }
    }
    return closest;
  }, []);

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!readyRef.current || (props.readOnly && tool !== 'pan')) return;
    const point = imagePoint(event);
    hoveredNodeRef.current = null;
    if (event.button === 2) {
      event.preventDefault();
      if (isDraftTool(tool) || (tool === 'anchor' && hitNode(point, true))) return;
      if (tool !== 'select' && tool !== 'anchor') return;
      const polygon = hitPolygon(point);
      if (!polygon || polygon.meta?.locked) return;
      const additive = event.shiftKey || event.ctrlKey || event.metaKey;
      const polygonIds = additive ? new Set(selectedPolygonIdsRef.current) : new Set<string>();
      polygonIds.add(polygon.id);
      const nodeIds = new Set<string>();
      for (const item of polygonsRef.current) {
        if (polygonIds.has(item.id)) for (const node of item.nodes) nodeIds.add(node.id);
      }
      selectedPolygonIdsRef.current = polygonIds;
      selectedNodeIdsRef.current = nodeIds;
      suppressContextMenuSelectionRef.current = false;
      event.currentTarget.setPointerCapture(event.pointerId);
      pointerRef.current = {
        id: event.pointerId,
        mode: 'polygons',
        start: point,
        original: clonePolygons(polygonsRef.current),
        polygonIds,
        moved: false,
      };
      notifySelection();
      render();
      return;
    }
    if (event.button !== 0) return;
    if (tool === 'pan') {
      event.currentTarget.setPointerCapture(event.pointerId);
      pointerRef.current = { id: event.pointerId, mode: 'pan', lastClient: { x: event.clientX, y: event.clientY } };
      return;
    }
    if (tool === 'point') {
      const hitRadius = 14 / viewRef.current.scale;
      const hit = breakpointsRef.current.points.find((item) => Math.hypot(item.x - point.x, item.y - point.y) <= hitRadius);
      const before = breakpointsRef.current.points.map((item) => ({ ...item }));
      if (hit) {
        event.currentTarget.setPointerCapture(event.pointerId);
        selectedPointIdRef.current = hit.id;
        pointerRef.current = { id: event.pointerId, mode: 'point', pointBefore: before, draggedPointId: hit.id, moved: false };
        render();
      } else {
        const created = { id: crypto.randomUUID(), x: point.x, y: point.y };
        pointUndoRef.current.push(before);
        pointRedoRef.current = [];
        selectedPointIdRef.current = created.id;
        breakpointsRef.current = { state: 'ANNOTATED', points: [...before, created] };
        render();
        notifyChange();
      }
      return;
    }
    if (isDraftTool(tool)) {
      const snapTolerance = 14 / viewRef.current.scale;
      const draft = draftRef.current.nodes;
      // Shift + chuột trái: TỰ HOÀN THIỆN — chèn các điểm bám biên tự do từ điểm vừa chấm tới mask đang trỏ. KHÔNG
      // hoàn tất polygon, vẫn ở P/Paint (người dùng xác nhận 2026-11-06). Mỗi điểm chèn là một bước nháp: Ctrl+Z gỡ từng điểm.
      if (event.shiftKey && draft.length) {
        insertAutoComplete(point);
        return;
      }
      const now = performance.now();
      // Cú nhấp thừa ngay sau khi hoàn tất bằng nhấp đúp (chuỗi 1-2-3 trên một điểm có sẵn): không chấm điểm mới.
      const completedAt = draftCompletedAtRef.current;
      if (completedAt && now - completedAt.time <= DOUBLE_CLICK_MS
          && Math.hypot(completedAt.x - point.x, completedAt.y - point.y) <= snapTolerance) {
        return;
      }
      // Nhấp lên một điểm đã chấm không chấm thêm; hai lần trúng cùng điểm trong DOUBLE_CLICK_MS thì hoàn tất.
      // Tầm trúng = tầm neo: điểm bị neo kéo tới biên (≤ snapTolerance) vẫn được coi là trúng khi nhấp lại chỗ cũ
      // (tầm 12 px cũ nhỏ hơn tầm neo 14 px, nên nhấp lại đúng chỗ vừa nhấp có lúc lại chấm thêm điểm trùng).
      const touched = draft.reduce<PolygonNode | null>((best, node) => {
        const gap = Math.hypot(node.x - point.x, node.y - point.y);
        return gap <= snapTolerance && (!best || gap < Math.hypot(best.x - point.x, best.y - point.y)) ? node : best;
      }, null);
      const subtracting = tool === 'brush' && paintModeRef.current === 'subtract';
      if (touched) {
        const previous = draftTouchRef.current;
        const count = previous && previous.id === touched.id && now - previous.time <= DOUBLE_CLICK_MS ? previous.count + 1 : 1;
        draftTouchRef.current = { id: touched.id, time: now, count };
        // Paint (−) (AD2): cú nhấp thứ hai trúng ĐIỂM VỪA CHẤM trong DOUBLE_CLICK_MS = nhấp đúp ở điểm cuối → kết thúc đường mở.
        const lastAdded = draftLastAddedRef.current;
        const endDoubleClick = subtracting && draft.length >= 2 && lastAdded?.id === touched.id && now - lastAdded.time <= DOUBLE_CLICK_MS;
        if (count >= 2 || endDoubleClick) {
          draftTouchRef.current = null;
          draftLastAddedRef.current = null;
          // Paint (−) (AD1): nhấp đúp lên ĐIỂM ĐẦU của bản nháp ≥ 3 điểm = khép kín và trừ; điểm khác = đường mở (cắt).
          const closed = subtracting && touched.id === draft[0].id && draft.length >= 3;
          if (completePolygon({ closed })) draftCompletedAtRef.current = { time: now, x: point.x, y: point.y };
          return;
        }
        render();
        return;
      }
      // NEO (người dùng xác nhận 2026-11-12): gần biên mask thì điểm nối vào đúng điểm đó; rơi giữa cạnh thì mask kia
      // được chèn đỉnh này để hai mask chung điểm. Tắt magnet thì chấm đúng vị trí con trỏ.
      // Paint (−) (người dùng xác nhận 2026-11-28, D5): điểm ĐẦU bắt buộc trên biên mask không khóa, tự hít kể cả khi tắt
      // nam châm; nhấp xa biên bị từ chối. Các điểm sau theo nút nam châm như cũ.
      // Từ 2026-12-01 (người dùng xác nhận: giữ đường chờ, cho nối tiếp) điểm đầu cũng được nằm trên một đường chờ.
      const forcedStart = subtracting && !draft.length;
      const start = forcedStart ? subtractStartPoint(polygonsRef.current, pendingCutsRef.current, point, snapTolerance) : null;
      if (forcedStart && !start) {
        subtractStartRejectedRef.current = true;
        onMessage('Paint (−): điểm đầu phải nằm trên biên mask hoặc trên đường chờ. Nhấp sát biên của một mask không khóa hoặc sát nét đỏ chờ.');
        render();
        return;
      }
      subtractStartRejectedRef.current = false;
      const snap = forcedStart ? start!.anchor : autoSnapTarget(point, snapTolerance);
      let effectivePoint = start ? start.point : snap ? snap.point : point;
      if (snap && !snap.vertexId) {
        const anchored = applyAnchor(polygonsRef.current, snap);
        effectivePoint = anchored.point;
        if (anchored.polygons !== polygonsRef.current) {
          commitPolygons(anchored.polygons);
          onMessage('Đã tạo anchor mới trên biên của mask cũ.');
        }
      }

      if (tool === 'polygon' && !draftRef.current.nodes.length && !snap) {
        const pocket = enclosedPocketHoverRef.current || findEnclosedPocketAtPoint(polygonsRef.current, point, 250 / viewRef.current.scale);
        if (pocket) {
          let finalNodes = pocket.nodes;
          for (const existing of polygonsRef.current) {
            const clipped = clipPolygonDifference(finalNodes, existing.nodes);
            if (clipped && clipped.length >= 3) {
              finalNodes = clipped;
            }
          }
          const created: AnnotationPolygon = {
            id: crypto.randomUUID(),
            label: nextLabel(polygonsRef.current, 'wart'),
            meta: { semantic: 'wart_flesh', source: 'human' },
            nodes: finalNodes,
          };
          const next = [...polygonsRef.current, created];
          commitPolygons(next);
          enclosedPocketHoverRef.current = null;
          enclosedPocketCursorRef.current = null;
          selectedNodeIdsRef.current.clear();
          selectedPolygonIdsRef.current = new Set([created.id]);
          onMessage('Đã tự động điền kín vùng giữa các mask.');
          onPolygonComplete?.();
          render();
          return;
        }
      }

      // Nhấp thường (kể cả lên biên mask khác hay điểm đầu) chỉ chấm một điểm, không hoàn tất polygon.
      const added = { id: crypto.randomUUID(), ...effectivePoint, isAnchor: true };
      if (!draftRef.current.nodes.length) draftToolRef.current = tool;
      draftRef.current.add(added);
      draftTouchRef.current = null;
      draftLastAddedRef.current = { id: added.id, time: now };
      render();
      return;
    }

    if (tool === 'cut') {
      if (!selectedPolygonIdsRef.current.size) {
        const polygon = hitPolygon(point);
        if (polygon) {
          selectedPolygonIdsRef.current = new Set([polygon.id]);
          notifySelection();
        }
      }
      event.currentTarget.setPointerCapture(event.pointerId);
      cutPathRef.current = [{ id: crypto.randomUUID(), ...point }];
      pointerRef.current = { id: event.pointerId, mode: 'cut', last: point };
      render();
      return;
    }
    if (tool === 'rectangle') {
      event.currentTarget.setPointerCapture(event.pointerId);
      pointerRef.current = { id: event.pointerId, mode: 'rectangle', start: point, current: point };
      render();
      return;
    }
    if (tool === 'circle') {
      event.currentTarget.setPointerCapture(event.pointerId);
      pointerRef.current = {
        id: event.pointerId,
        mode: 'circle',
        start: point,
        current: point,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
      };
      render();
      return;
    }
    if (tool === 'anchor') {
      const nodeHit = hitNode(point, true);
      if (nodeHit && !nodeHit.polygon.meta?.locked) {
        selectedNodeIdsRef.current = new Set([nodeHit.node.id]);
        selectedPolygonIdsRef.current = new Set([nodeHit.polygon.id]);
        event.currentTarget.setPointerCapture(event.pointerId);
        pointerRef.current = {
          id: event.pointerId,
          mode: 'nodes',
          start: point,
          original: clonePolygons(polygonsRef.current),
          polygonIds: new Set([nodeHit.polygon.id]),
          nodeIds: new Set([nodeHit.node.id]),
          moved: false,
        };
        notifySelection();
        render();
        return;
      }

      const hitTolerance = 14 / viewRef.current.scale;
      const closest = findClosestPolygonEdge(point, hitTolerance);
      if (closest) {
        const before = clonePolygons(polygonsRef.current);
        const edgeStart = closest.polygon.nodes[closest.edgeIndex];
        const edgeEnd = closest.polygon.nodes[(closest.edgeIndex + 1) % closest.polygon.nodes.length];
        const endpointTolerance = 6 / viewRef.current.scale;
        const existingVertex = Math.hypot(closest.point.x - edgeStart.x, closest.point.y - edgeStart.y) <= endpointTolerance
          ? edgeStart
          : Math.hypot(closest.point.x - edgeEnd.x, closest.point.y - edgeEnd.y) <= endpointTolerance ? edgeEnd : null;

        let targetNode: PolygonNode;
        let nextPolygons: AnnotationPolygon[];

        if (existingVertex) {
          targetNode = { ...existingVertex, isAnchor: true };
          nextPolygons = polygonsRef.current.map((p) => p.id === closest.polygon.id
            ? {
                ...p,
                nodes: p.nodes.map((n) => n.id === existingVertex.id ? targetNode : n),
              }
            : p);
        } else {
          const { polygon: updated, node: insertedNode } = insertNodeAtEdge(
            closest.polygon,
            closest.edgeIndex,
            closest.point,
          );
          targetNode = insertedNode;
          nextPolygons = polygonsRef.current.map((p) => p.id === closest.polygon.id ? updated : p);
        }

        polygonsRef.current = nextPolygons;
        polygonModeRef.current = true;
        operationsRef.current = polygonOperation(nextPolygons);
        humanActionRef.current = 'MODIFIED';
        selectedPolygonIdsRef.current = new Set([closest.polygon.id]);
        selectedNodeIdsRef.current = new Set([targetNode.id]);
        anchorHoverRef.current = null;

        event.currentTarget.setPointerCapture(event.pointerId);
        pointerRef.current = {
          id: event.pointerId,
          mode: 'nodes',
          start: point,
          original: clonePolygons(nextPolygons),
          historyBefore: before,
          polygonIds: new Set([closest.polygon.id]),
          nodeIds: new Set([targetNode.id]),
          moved: true,
        };
        notifySelection();
        notifyChange('MODIFIED', nextPolygons);
        onMessage('Đã tạo anchor point trên viền. Hãy kéo để chỉnh hình dạng mask.');
        render();
        return;
      }

      const hitPoly = hitPolygon(point);
      if (hitPoly) {
        selectedPolygonIdsRef.current = new Set([hitPoly.id]);
        selectedNodeIdsRef.current.clear();
        notifySelection();
        render();
        return;
      }

      selectedPolygonIdsRef.current.clear();
      selectedNodeIdsRef.current.clear();
      notifySelection();
      render();
      return;
    }

    const additive = event.shiftKey || event.ctrlKey || event.metaKey;
    const nodeHit = hitNode(point);
    if (nodeHit) {
      event.preventDefault();
      if (nodeHit.polygon.meta?.locked) {
        selectedNodeIdsRef.current.clear();
        selectedPolygonIdsRef.current = new Set([nodeHit.polygon.id]);
        notifySelection();
        render();
        onMessage('Polygon đang khóa. Mở khóa để chỉnh sửa điểm.');
        return;
      }
      if (!additive && !selectedNodeIdsRef.current.has(nodeHit.node.id)) selectedNodeIdsRef.current.clear();
      selectedNodeIdsRef.current.add(nodeHit.node.id);
      if (!additive) selectedPolygonIdsRef.current = new Set([nodeHit.polygon.id]);
      else selectedPolygonIdsRef.current.add(nodeHit.polygon.id);
      event.currentTarget.setPointerCapture(event.pointerId);
      pointerRef.current = {
        id: event.pointerId,
        mode: 'nodes',
        start: point,
        original: polygonsRef.current,
        polygonIds: new Set(polygonsRef.current.filter((polygon) => polygonRings(polygon).some((ring) => ring.some((node) => selectedNodeIdsRef.current.has(node.id)))).map((polygon) => polygon.id)),
        nodeIds: new Set(selectedNodeIdsRef.current),
        moved: false,
        grab: { x: nodeHit.node.x, y: nodeHit.node.y },
        lastPoint: point,
      };
      notifySelection();
      // Vẽ lại toàn bộ một lần: lớp vector hiện gợi ý neo (đỉnh các polygon khác) trong lúc kéo.
      render();
      return;
    }
    const polygonHit = hitPolygon(point);
    if (!additive) {
      selectedNodeIdsRef.current.clear();
      selectedPolygonIdsRef.current.clear();
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    marqueeRef.current = { start: point, end: point, additive };
    pointerRef.current = { id: event.pointerId, mode: 'marquee', start: point, additive, clickPolygonId: polygonHit?.id };
    notifySelection();
    render();
  };

  const onDoubleClick = (event: React.MouseEvent<HTMLCanvasElement>) => {
    if (props.readOnly) return;
    if (isDraftTool(tool)) {
      event.preventDefault();
      // Hoàn tất bằng nhấp đúp do onPointerDown tự đếm (xem draftTouchRef): sự kiện dblclick của trình duyệt không
      // phân biệt được "nhấp đúp lên điểm vừa vẽ" với "nhấp đúp ở chỗ trống". Ở đây chỉ chặn hành vi mặc định.
      render();
      return;
    }
    if (tool !== 'select' || !readyRef.current) return;
    event.preventDefault();
    const point = imagePoint(event);
    const hitTolerance = 14 / viewRef.current.scale;
    let closest: { polygon: AnnotationPolygon; edgeIndex: number; ring: PolygonNode[]; point: ImagePoint; distance: number } | null = null;
    for (let index = polygonsRef.current.length - 1; index >= 0; index -= 1) {
      const polygon = polygonsRef.current[index];
      const bounds = polygonBounds(polygon);
      if (point.x < bounds.left - hitTolerance || point.x > bounds.right + hitTolerance
          || point.y < bounds.top - hitTolerance || point.y > bounds.bottom + hitTolerance) continue;
      const edge = closestPolygonEdge(polygon, point);
      if (edge && edge.distance <= hitTolerance && (!closest || edge.distance < closest.distance)) {
        closest = { polygon, ...edge };
      }
    }
    if (!closest) {
      onMessage('Hãy nhấp đúp gần đường biên polygon để thêm node.');
      return;
    }
    if (closest.polygon.meta?.locked) {
      onMessage('Polygon đang khóa. Mở khóa để thêm điểm.');
      return;
    }
    const edgeStart = closest.ring[closest.edgeIndex];
    const edgeEnd = closest.ring[(closest.edgeIndex + 1) % closest.ring.length];
    const endpointTolerance = 6 / viewRef.current.scale;
    const existingNode = Math.hypot(closest.point.x - edgeStart.x, closest.point.y - edgeStart.y) <= endpointTolerance
      ? edgeStart
      : Math.hypot(closest.point.x - edgeEnd.x, closest.point.y - edgeEnd.y) <= endpointTolerance ? edgeEnd : null;
    if (existingNode) {
      selectedPolygonIdsRef.current = new Set([closest.polygon.id]);
      selectedNodeIdsRef.current = new Set([existingNode.id]);
      notifySelection();
      render();
      return;
    }
    const insertedNode = { id: crypto.randomUUID(), ...closest.point };
    selectedPolygonIdsRef.current = new Set([closest.polygon.id]);
    selectedNodeIdsRef.current = new Set([insertedNode.id]);
    const next = polygonsRef.current.map((polygon) => polygon.id === closest!.polygon.id
      ? {
        ...polygon,
        nodes: polygon.nodes === closest!.ring
          ? [...polygon.nodes.slice(0, closest!.edgeIndex + 1), insertedNode, ...polygon.nodes.slice(closest!.edgeIndex + 1)]
          : polygon.nodes,
        holes: polygon.holes?.map((ring) => ring === closest!.ring
          ? [...ring.slice(0, closest!.edgeIndex + 1), insertedNode, ...ring.slice(closest!.edgeIndex + 1)] : ring),
      }
      : polygon);
    commitPolygons(next);
    onMessage('Đã thêm node mới vào biên polygon.');
  };

  const onContextMenu = (event: React.MouseEvent<HTMLCanvasElement>) => {
    if (props.readOnly) { event.preventDefault(); return; }
    event.preventDefault();
    if (!readyRef.current) return;
    const point = imagePoint(event);
    if (isDraftTool(tool)) {
      const hit = draftRef.current.nodes.find((node) => Math.hypot(node.x - point.x, node.y - point.y) <= 12 / viewRef.current.scale);
      if (hit) {
        draftRef.current.remove(hit.id);
        hoveredNodeRef.current = null;
        render();
      }
      return;
    }
    if (tool !== 'select') return;
    const nodeHit = hitNode(point);
    if (nodeHit) {
      if (nodeHit.polygon.meta?.locked) {
        onMessage('Polygon đang khóa. Mở khóa để xóa điểm.');
        return;
      }
      if (nodeHit.ring.length <= 3) {
        onMessage('Polygon cần ít nhất 3 điểm. Chọn polygon và nhấn Delete để xóa cả vùng.');
        return;
      }
      hoveredNodeRef.current = null;
      selectedNodeIdsRef.current.delete(nodeHit.node.id);
      commitPolygons(polygonsRef.current.map((polygon) => polygon.id === nodeHit.polygon.id
        ? { ...polygon, nodes: polygon.nodes.filter((node) => node.id !== nodeHit.node.id), holes: polygon.holes?.map((ring) => ring.filter((node) => node.id !== nodeHit.node.id)) } : polygon));
      return;
    }
    const polygon = hitPolygon(point);
    if (!polygon) return;
    const additive = event.shiftKey || event.ctrlKey || event.metaKey;
    const nodeIds = additive ? new Set(selectedNodeIdsRef.current) : new Set<string>();
    const polygonIds = additive ? new Set(selectedPolygonIdsRef.current) : new Set<string>();
    if (!polygon.meta?.locked) {
      for (const node of polygonRings(polygon).flat()) nodeIds.add(node.id);
    }
    polygonIds.add(polygon.id);
    selectedNodeIdsRef.current = nodeIds;
    selectedPolygonIdsRef.current = polygonIds;
    notifySelection();
    render();
  };

  /**
   * Xem trước khi kéo node/polygon (pointermove và nhấn/nhả Shift giữa chừng dùng chung). Trong Select, kéo đúng
   * một node + giữ Shift: NEO vào mask đang trỏ và TỰ HOÀN THIỆN cạnh tới điểm kề đã nằm trên biên đó
   * (planNodeAnchorDrag, người dùng xác nhận 2026-11-12). Không giữ Shift thì magnet như cũ.
   */
  const updateNodeDrag = (
    active: Extract<PointerActivity, { mode: 'nodes' | 'polygons' }>,
    point: ImagePoint,
    shift: boolean,
  ) => {
    let deltaX = point.x - active.start.x;
    let deltaY = point.y - active.start.y;
    let plan: NodeAnchorPlan | null = null;
    if (active.mode === 'nodes' && tool === 'select' && shift && active.nodeIds.size === 1 && active.polygonIds.size === 1) {
      const [nodeId] = active.nodeIds;
      const [polygonId] = active.polygonIds;
      active.others ??= active.original.filter((polygon) => polygon.id !== polygonId);
      plan = planNodeAnchorDrag({
        polygons: active.original, others: active.others, polygonId, nodeId, cursor: point, tolerance: 14 / viewRef.current.scale,
      });
    }
    if (active.mode === 'nodes') active.anchor = plan;
    const anchorPreview = plan ? { routes: plan.routes, target: plan.target.point } : null;
    if (anchorPreview || nodeAnchorPreviewRef.current) {
      nodeAnchorPreviewRef.current = anchorPreview;
      renderDraft();
    }
    if (!plan && active.mode === 'nodes' && active.grab && tool === 'select') {
      // Magnet: node đang nắm dính vào đỉnh gần nhất (≤ MAGNET_RADIUS px màn hình) của mask không tham gia kéo; mọi node
      // đang kéo dịch cùng một đoạn. Không hút vào đỉnh của chính polygon đang kéo (tránh chồng đỉnh kề).
      const target = magnetRef.current
        ? nearestMagnetVertex(active.original, active.polygonIds, active.grab.x + deltaX, active.grab.y + deltaY, MAGNET_RADIUS / viewRef.current.scale)
        : null;
      if (target) {
        deltaX = target.x - active.grab.x;
        deltaY = target.y - active.grab.y;
      }
      if (target?.x !== magnetTargetRef.current?.x || target?.y !== magnetTargetRef.current?.y) {
        magnetTargetRef.current = target;
        renderDraft();
      }
    } else if (magnetTargetRef.current) {
      magnetTargetRef.current = null;
      renderDraft();
    }
    active.moved = active.moved || Math.hypot(deltaX, deltaY) > 0.5 || Boolean(plan);
    const previous = polygonsRef.current;
    const wasPolygonMode = polygonModeRef.current;
    polygonsRef.current = plan
      ? active.original.map((polygon) => (polygon.id === plan!.preview.id ? plan!.preview : polygon))
      : active.original.map((polygon) => {
        if (polygon.meta?.locked) return polygon;
        if (!active.polygonIds.has(polygon.id)) return polygon;
        if (active.mode === 'polygons') {
          const translate = (node: PolygonNode) => ({ ...node, x: Math.max(0, Math.min(width, node.x + deltaX)), y: Math.max(0, Math.min(height, node.y + deltaY)) });
          return { ...polygon, nodes: polygon.nodes.map(translate), holes: polygon.holes?.map((ring) => ring.map(translate)) };
        }
        return {
          ...polygon,
          nodes: tool === 'anchor' ? computeSmoothNodeDisplacements(polygon.nodes, active.nodeIds, deltaX, deltaY, width, height) : polygon.nodes.map((node) => active.nodeIds.has(node.id)
            ? { ...node, x: Math.max(0, Math.min(width, node.x + deltaX)), y: Math.max(0, Math.min(height, node.y + deltaY)) }
            : node),
          holes: polygon.holes?.map((ring) => ring.map((node) => active.nodeIds.has(node.id)
            ? { ...node, x: Math.max(0, Math.min(width, node.x + deltaX)), y: Math.max(0, Math.min(height, node.y + deltaY)) } : node)),
        };
      });
    polygonModeRef.current = true;
    // Dirty rectangle: only where the moved polygons were drawn last frame and are drawn now.
    const next = polygonsRef.current;
    let dirtyRect: PolygonBounds | null = null;
    if (wasPolygonMode && previous.length === next.length) {
      const scale = viewRef.current.scale;
      for (let index = 0; index < next.length; index += 1) {
        if (previous[index] === next[index]) continue;
        for (const extent of [vectorExtent(previous[index], scale), vectorExtent(next[index], scale)]) {
          dirtyRect = dirtyRect ? {
            left: Math.min(dirtyRect.left, extent.left), top: Math.min(dirtyRect.top, extent.top),
            right: Math.max(dirtyRect.right, extent.right), bottom: Math.max(dirtyRect.bottom, extent.bottom),
          } : extent;
        }
      }
    }
    if (dirtyRect) invalidateVectors(dirtyRect); else render();
  };
  nodeDragRef.current = updateNodeDrag;

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (props.readOnly && pointerRef.current?.mode !== 'pan') { pointerRef.current = null; return; }
    const active = pointerRef.current;
    if (!active) {
      const point = imagePoint(event);
      if (tool === 'anchor') {
        const hitTolerance = 14 / viewRef.current.scale;
        const closest = findClosestPolygonEdge(point, hitTolerance);
        const nodeHit = hitNode(point, true);
        const nextHovered = nodeHit?.node ?? null;
        const nextAnchorHover = closest && !nodeHit
          ? { polygon: closest.polygon, edgeIndex: closest.edgeIndex, point: closest.point }
          : null;
        let needsRender = false;
        if (hoveredNodeRef.current?.id !== nextHovered?.id) {
          hoveredNodeRef.current = nextHovered;
          needsRender = true;
        }
        if (
          anchorHoverRef.current?.polygon.id !== nextAnchorHover?.polygon.id
          || anchorHoverRef.current?.edgeIndex !== nextAnchorHover?.edgeIndex
          || Math.hypot(
            (anchorHoverRef.current?.point.x ?? 0) - (nextAnchorHover?.point.x ?? 0),
            (anchorHoverRef.current?.point.y ?? 0) - (nextAnchorHover?.point.y ?? 0),
          ) > 1
        ) {
          anchorHoverRef.current = nextAnchorHover;
          needsRender = true;
        }
        if (needsRender) renderDraft();
        return;
      }
      if (isDraftTool(tool)) {
        const snapTolerance = 14 / viewRef.current.scale;
        // NEO: vòng chỉ báo tại điểm biên mà nhấp chuột sẽ nối vào (không có khi tắt magnet). Điểm đầu Paint (−) luôn hít
        // biên (D5, 2026-11-28) nên vòng chỉ báo cũng hiện khi tắt magnet; từ 2026-12-01 cả khi trỏ sát đường chờ (vòng
        // chỉ báo không kèm nhãn "Tạo anchor" vì không chèn đỉnh vào mask nào: ring -1).
        let snap: AnchorTarget | null;
        if (tool === 'brush' && paintModeRef.current === 'subtract' && !draftRef.current.nodes.length) {
          const start = subtractStartPoint(polygonsRef.current, pendingCutsRef.current, point, snapTolerance);
          snap = start ? start.anchor ?? { polygonId: '', ring: -1, edgeIndex: -1, point: start.point, vertexId: 'pending-cut' } : null;
        } else {
          snap = autoSnapTarget(point, snapTolerance);
        }
        snapTargetRef.current = snap;
        const effectivePoint = snap ? snap.point : point;

        if (draftRef.current.nodes.length) {
          enclosedPocketHoverRef.current = null;
          enclosedPocketCursorRef.current = null;
          polygonHoverRef.current = effectivePoint;
          polygonCursorRef.current = point;
          // Chỉ xem trước tự hoàn thiện khi giữ Shift; không giữ Shift thì vẽ tay bình thường.
          draftAutofillRef.current = autoAnchorPreview(event.shiftKey);
        } else {
          polygonHoverRef.current = null;
          draftAutofillRef.current = null;
          if (!snap && tool === 'polygon') {
            const pocket = findEnclosedPocketAtPoint(polygonsRef.current, point, 250 / viewRef.current.scale);
            enclosedPocketHoverRef.current = pocket;
            enclosedPocketCursorRef.current = pocket ? point : null;
          } else {
            enclosedPocketHoverRef.current = null;
            enclosedPocketCursorRef.current = null;
          }
        }

        const hovered = draftRef.current.nodes.find((node) => Math.hypot(node.x - effectivePoint.x, node.y - effectivePoint.y) <= 12 / viewRef.current.scale) ?? null;
        if (hoveredNodeRef.current?.id !== hovered?.id) {
          hoveredNodeRef.current = hovered;
        }
        renderDraft();
        return;
      }
      const hovered = tool === 'select' ? hitNode(point)?.node ?? null : null;
      // Hover and the draft preview live on the stage: no outline redraw needed.
      if (hoveredNodeRef.current?.id !== hovered?.id) {
        hoveredNodeRef.current = hovered;
        scheduleFrame();
      }
      return;
    }
    if (active.id !== event.pointerId) return;
    event.preventDefault();
    if (active.mode === 'pan') {
      viewRef.current.x += event.clientX - active.lastClient.x;
      viewRef.current.y += event.clientY - active.lastClient.y;
      active.lastClient = { x: event.clientX, y: event.clientY };
      fittedRef.current = true;
      renderView();
      return;
    }
    const point = imagePoint(event);
    if (active.mode === 'rectangle') {
      active.current = point;
      render();
      return;
    }
    if (active.mode === 'circle') {
      active.current = point;
      active.shiftKey = event.shiftKey;
      active.altKey = event.altKey;
      render();
      return;
    }
    if (active.mode === 'cut') {
      if (Math.hypot(point.x - active.last.x, point.y - active.last.y) >= 2 / viewRef.current.scale) {
        cutPathRef.current = [...cutPathRef.current, { id: crypto.randomUUID(), ...point }];
        active.last = point;
        render();
      }
      return;
    }
    if (active.mode === 'nodes' || active.mode === 'polygons') {
      if (active.mode === 'nodes') active.lastPoint = point;
      updateNodeDrag(active, point, event.shiftKey);
      return;
    }

    if (active.mode === 'marquee') {
      marqueeRef.current = { start: active.start, end: point, additive: active.additive };
      renderDraft();
      return;
    }
    const next = breakpointsRef.current.points.map((item) => item.id === active.draggedPointId ? { ...item, ...point } : item);
    const original = active.pointBefore.find((item) => item.id === active.draggedPointId);
    active.moved = active.moved || Boolean(original && Math.hypot(original.x - point.x, original.y - point.y) > 0.5);
    breakpointsRef.current = { state: 'ANNOTATED', points: next };
    render();
  };

  // Kéo thumb: mỗi px của thumb tương ứng (tổng chiều dài − khung) / (rãnh − thumb) px của view.
  const onScrollThumbDown = (event: React.PointerEvent<HTMLDivElement>, axis: 'h' | 'v') => {
    event.stopPropagation();
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.classList.add('dragging');
    scrollDragRef.current = { axis, pointerId: event.pointerId, last: axis === 'h' ? event.clientX : event.clientY };
  };
  const onScrollThumbMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = scrollDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const client = drag.axis === 'h' ? event.clientX : event.clientY;
    const metrics = scrollMetricsRef.current[drag.axis];
    const moved = (client - drag.last) * ((metrics.total - metrics.size) / Math.max(1, metrics.track - metrics.thumb));
    drag.last = client;
    if (drag.axis === 'h') viewRef.current.x -= moved; else viewRef.current.y -= moved;
    renderView();
  };
  const onScrollThumbUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (scrollDragRef.current?.pointerId !== event.pointerId) return;
    scrollDragRef.current = null;
    event.currentTarget.classList.remove('dragging');
  };
  // Bấm vào rãnh: đưa thumb về giữa chỗ bấm.
  const onScrollTrackDown = (event: React.PointerEvent<HTMLDivElement>, axis: 'h' | 'v') => {
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    const metrics = scrollMetricsRef.current[axis];
    const at = (axis === 'h' ? event.clientX - rect.left : event.clientY - rect.top) - metrics.thumb / 2;
    const offset = metrics.start + (Math.max(0, Math.min(metrics.track - metrics.thumb, at)) / Math.max(1, metrics.track - metrics.thumb)) * (metrics.total - metrics.size);
    if (axis === 'h') viewRef.current.x = 18 - offset; else viewRef.current.y = 18 - offset;
    renderView();
  };

  const onPointerLeave = () => {
    hoveredNodeRef.current = null;
    anchorHoverRef.current = null;
    enclosedPocketHoverRef.current = null;
    enclosedPocketCursorRef.current = null;
    renderDraft();
    if (pointerRef.current) return;
    if (snapTargetRef.current) {
      snapTargetRef.current = null;
      renderDraft();
    }
    if (polygonHoverRef.current) {
      polygonHoverRef.current = null;
      render();
    }
  };

  const onPointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (props.readOnly && pointerRef.current?.mode !== 'pan') { pointerRef.current = null; return; }
    const active = pointerRef.current;
    if (!active || active.id !== event.pointerId) return;
    pointerRef.current = null;
    if (active.mode === 'nodes' || active.mode === 'polygons') {
      if (magnetTargetRef.current) { magnetTargetRef.current = null; renderDraft(); }
      if (nodeAnchorPreviewRef.current) { nodeAnchorPreviewRef.current = null; renderDraft(); }
      const plan = active.mode === 'nodes' ? active.anchor : null;
      if (active.moved) {
        // Kéo + Shift: commit P đã neo + tự hoàn thiện cùng đỉnh neo chèn vào mask đích, một bước history.
        const moved = plan ? plan.next : polygonsRef.current;
        const original = active.mode === 'nodes' ? active.historyBefore ?? active.original : active.original;
        polygonsRef.current = original;
        const before = { operations: polygonOperation(original), polygons: original, vectorsCurrent: vectorsCurrent() };
        if (!commitPolygons(moved, before)) render();
        else if (plan) {
          onMessage(plan.inserted
            ? `Đã neo điểm vào biên mask và tự hoàn thiện ${plan.inserted} điểm dọc biên.`
            : 'Đã neo điểm vào biên mask.');
        }
      } else if (tool === 'select' && active.mode === 'nodes') {
        // Ẩn gợi ý neo đã hiện trong lúc giữ chuột.
        render();
      }
      return;
    }
    if (active.mode === 'cut') {
      render();
      return;
    }
    if (active.mode === 'rectangle') {
      const minX = Math.min(active.start.x, active.current.x);
      const maxX = Math.max(active.start.x, active.current.x);
      const minY = Math.min(active.start.y, active.current.y);
      const maxY = Math.max(active.start.y, active.current.y);
      if (maxX - minX >= 4 && maxY - minY >= 4) {
        const created = createRectanglePolygon(active.start, active.current);
        created.label = nextLabel(polygonsRef.current, 'wart');
        created.meta = { semantic: 'wart_flesh', source: 'human' };
        selectedNodeIdsRef.current.clear();
        selectedPolygonIdsRef.current = new Set([created.id]);
        commitPolygons([...polygonsRef.current, created]);
        onMessage('Đã tạo mask hình chữ nhật.');
        onPolygonComplete?.();
      }
      render();
      return;
    }
    if (active.mode === 'circle') {
      let cx: number;
      let cy: number;
      let rx: number;
      let ry: number;
      if (active.altKey) {
        cx = active.start.x;
        cy = active.start.y;
        if (active.shiftKey) {
          const r = Math.hypot(active.current.x - active.start.x, active.current.y - active.start.y);
          rx = r;
          ry = r;
        } else {
          rx = Math.abs(active.current.x - active.start.x);
          ry = Math.abs(active.current.y - active.start.y);
        }
      } else {
        const minX = Math.min(active.start.x, active.current.x);
        const maxX = Math.max(active.start.x, active.current.x);
        const minY = Math.min(active.start.y, active.current.y);
        const maxY = Math.max(active.start.y, active.current.y);
        rx = (maxX - minX) / 2;
        ry = (maxY - minY) / 2;
        if (active.shiftKey) {
          const r = Math.max(rx, ry);
          rx = r;
          ry = r;
          cx = active.start.x < active.current.x ? active.start.x + r : active.start.x - r;
          cy = active.start.y < active.current.y ? active.start.y + r : active.start.y - r;
        } else {
          cx = minX + rx;
          cy = minY + ry;
        }
      }
      if (rx >= 3 && ry >= 3) {
        const created = createCirclePolygon({ x: cx, y: cy }, rx, ry, 32);
        created.label = nextLabel(polygonsRef.current, 'wart');
        created.meta = { semantic: 'wart_flesh', source: 'human' };
        selectedNodeIdsRef.current.clear();
        selectedPolygonIdsRef.current = new Set([created.id]);
        commitPolygons([...polygonsRef.current, created]);
        onMessage('Đã tạo mask hình tròn.');
        onPolygonComplete?.();
      }
      render();
      return;
    }
    if (active.mode === 'marquee') {
      const marquee = marqueeRef.current;
      marqueeRef.current = null;
      if (marquee) {
        const clickTolerance = 3 / viewRef.current.scale;
        const isClick = Math.hypot(marquee.end.x - marquee.start.x, marquee.end.y - marquee.start.y) <= clickTolerance;
        if (isClick && active.clickPolygonId) {
          selectedNodeIdsRef.current.clear();
          selectedPolygonIdsRef.current = active.additive
            ? new Set([...selectedPolygonIdsRef.current, active.clickPolygonId])
            : new Set([active.clickPolygonId]);
          notifySelection();
          render();
          return;
        }
        const left = Math.min(marquee.start.x, marquee.end.x);
        const right = Math.max(marquee.start.x, marquee.end.x);
        const top = Math.min(marquee.start.y, marquee.end.y);
        const bottom = Math.max(marquee.start.y, marquee.end.y);
        const selected = marquee.additive ? new Set(selectedNodeIdsRef.current) : new Set<string>();
        const polygonIds = marquee.additive ? new Set(selectedPolygonIdsRef.current) : new Set<string>();
        for (const polygon of polygonsRef.current) {
          for (const node of polygonRings(polygon).flat()) {
            if (node.x >= left && node.x <= right && node.y >= top && node.y <= bottom) {
              if (!polygon.meta?.locked) selected.add(node.id);
              polygonIds.add(polygon.id);
            }
          }
        }
        selectedNodeIdsRef.current = selected;
        selectedPolygonIdsRef.current = polygonIds;
        notifySelection();
      }
      render();
      return;
    }
    if (active.mode === 'point' && active.moved) {
      pointUndoRef.current.push(active.pointBefore);
      pointRedoRef.current = [];
      notifyChange();
    }
  };

  /**
   * Restores one side of a history entry. Every entry is a polygon state that describes the mask (commitPolygons
   * refuses edits on a raster that is not traced yet), so it is restored exactly from its polygons.
   */
  const restoreDocument = useCallback((state: DocumentState) => {
    hoveredNodeRef.current = null;
    selectedNodeIdsRef.current.clear();
    selectedPolygonIdsRef.current.clear();
    operationsRef.current = [...state.operations];
    humanActionRef.current = 'MODIFIED';
    maskRevisionRef.current += 1;
    polygonsRef.current = state.polygons;
    polygonModeRef.current = true;
    vectorRevisionRef.current = maskRevisionRef.current;
    vectorStatusRef.current = 'READY';
    vectorCacheRef.current = { revision: maskRevisionRef.current, status: 'READY', polygons: state.polygons };
    rebuildPolygonTint(state.polygons);
    render();
    notifyChange('MODIFIED');
    notifySelection();
  }, [notifyChange, notifySelection, rebuildPolygonTint, render]);

  const undo = useCallback(() => {
    if (pointerRef.current) return;
    // Placing a new polygon: step back through its points only (one point per undo). Once every point
    // was undone, the draft is left and undo continues with the global history.
    const draftStep = draftRef.current.undo();
    if (draftStep === 'draft') {
      hoveredNodeRef.current = null;
      render();
      return;
    }
    if (draftStep === 'blocked') return;
    if (tool === 'point') {
      const previous = pointUndoRef.current.pop();
      if (!previous) return;
      pointRedoRef.current.push(breakpointsRef.current.points.map((point) => ({ ...point })));
      breakpointsRef.current = { state: previous.length ? 'ANNOTATED' : 'NOT_ANNOTATED', points: previous };
      selectedPointIdRef.current = null;
      render();
      notifyChange();
      return;
    }
    const entry = historyUndoRef.current.pop();
    if (!entry) { render(); return; }
    historyRedoRef.current.push(entry);
    restoreDocument(entry.before);
  }, [notifyChange, render, restoreDocument, tool]);

  const redo = useCallback(() => {
    if (pointerRef.current) return;
    const draftStep = draftRef.current.redo();
    if (draftStep === 'draft') {
      hoveredNodeRef.current = null;
      render();
      return;
    }
    if (draftStep === 'blocked') return;
    if (tool === 'point') {
      const next = pointRedoRef.current.pop();
      if (!next) return;
      pointUndoRef.current.push(breakpointsRef.current.points.map((point) => ({ ...point })));
      breakpointsRef.current = { state: next.length ? 'ANNOTATED' : 'NOT_ANNOTATED', points: next };
      selectedPointIdRef.current = null;
      render();
      notifyChange();
      return;
    }
    const entry = historyRedoRef.current.pop();
    if (!entry) return;
    historyUndoRef.current.push(entry);
    restoreDocument(entry.after);
  }, [notifyChange, render, restoreDocument, tool]);

  const beginPolygonEdit = useCallback(() => {
    if (vectorRevisionRef.current === maskRevisionRef.current) {
      polygonModeRef.current = true;
      invalidateMask();
      render();
      return polygonsRef.current.length;
    }
    polygonModeRef.current = false;
    scheduleVectorizationRef.current(0);
    onMessage('Đang chuẩn bị biên polygon… Mask raster vẫn hiển thị trong lúc chờ.');
    invalidateMask();
    render();
    return 0;
  }, [invalidateMask, onMessage, render]);

  const selectPolygon = useCallback((polygonId: string) => {
    if (!polygonsRef.current.some((polygon) => polygon.id === polygonId)) return;
    selectedNodeIdsRef.current.clear();
    selectedPolygonIdsRef.current = new Set([polygonId]);
    notifySelection();
    render();
  }, [notifySelection, render]);

  const toggleSelectedPolygonLock = useCallback(() => {
    if (selectedPolygonIdsRef.current.size !== 1) {
      onMessage('Hãy chọn đúng một polygon để khóa hoặc mở khóa.');
      return false;
    }
    const selectedId = [...selectedPolygonIdsRef.current][0];
    const selected = polygonsRef.current.find((polygon) => polygon.id === selectedId);
    if (!selected) return false;
    const locked = !selected.meta?.locked;
    const next = polygonsRef.current.map((polygon) => polygon.id === selectedId
      ? { ...polygon, meta: { ...polygon.meta, locked, source: 'human' as const } }
      : polygon);
    selectedNodeIdsRef.current.clear();
    commitPolygons(next);
    onMessage(locked ? `Đã khóa polygon ${selected.label}.` : `Đã mở khóa polygon ${selected.label}.`);
    return true;
  }, [commitPolygons, onMessage]);

  const updateSelectedPolygonLabel = useCallback((label: string, kind: PolygonLabelKind) => {
    const normalizedLabel = label.trim();
    if (!normalizedLabel || !selectedPolygonIdsRef.current.size) {
      onMessage('Hãy chọn polygon và nhập label hợp lệ.');
      return false;
    }
    if (polygonsRef.current.some((polygon) => selectedPolygonIdsRef.current.has(polygon.id) && polygon.meta?.locked)) {
      onMessage('Polygon \u0111ang kh\u00f3a. M\u1edf kh\u00f3a \u0111\u1ec3 \u0111\u1ed5i label.');
      return false;
    }
    const next = polygonsRef.current.map((polygon) => (
      selectedPolygonIdsRef.current.has(polygon.id)
        ? {
          ...polygon,
          label: normalizedLabel,
          meta: { ...polygon.meta, semantic: semanticForLabelKind(kind), source: 'human' as const },
        }
        : polygon
    ));
    if (next.every((polygon, index) => polygon.label === polygonsRef.current[index].label)) return true;
    commitPolygons(next);
    onMessage(`Đã gán label “${normalizedLabel}” cho ${selectedPolygonIdsRef.current.size} polygon.`);
    return true;
  }, [commitPolygons, onMessage]);

  const groupSelectedPolygons = useCallback(() => {
    const selectedIds = selectedPolygonIdsRef.current;
    const selected = polygonsRef.current.filter((polygon) => selectedIds.has(polygon.id));
    if (selected.some((polygon) => polygon.meta?.locked)) {
      onMessage('Hãy mở khóa các polygon trước khi gộp.');
      return false;
    }
    if (polygonsRef.current.some((polygon) => selectedPolygonIdsRef.current.has(polygon.id) && polygon.meta?.locked)) {
      onMessage('Polygon đang khóa. Mở khóa để đổi label.');
      return false;
    }
    const result = mergePolygonsIntoSingle(selected);
    if (!result.polygon) {
      onMessage(result.error || 'Không thể gộp polygon.');
      return false;
    }

    const merged = result.polygon;
    const firstSelectedIndex = polygonsRef.current.findIndex((polygon) => selectedIds.has(polygon.id));
    const next = polygonsRef.current.flatMap((polygon, index) => {
      if (index === firstSelectedIndex) return [merged];
      return selectedIds.has(polygon.id) ? [] : [polygon];
    });
    selectedNodeIdsRef.current.clear();
    selectedPolygonIdsRef.current = new Set([merged.id]);
    commitPolygons(next);
    onMessage(`Đã gộp ${selected.length} polygon thành 1 vùng.`);
    return true;
  }, [commitPolygons, onMessage]);

  const smoothSelectedPolygons = useCallback(() => {
    const selectedIds = selectedPolygonIdsRef.current;
    if (!selectedIds.size) {
      onMessage('Hãy chọn polygon cần làm mịn.');
      return false;
    }
    let count = 0;
    const next = polygonsRef.current.map((polygon) => {
      if (!selectedIds.has(polygon.id) || polygon.meta?.locked) return polygon;
      const smoothed = smoothPolygon(polygon, { width, height });
      if (smoothed !== polygon) count += 1;
      return smoothed;
    });
    if (!count) {
      onMessage('Polygon đã chọn quá nhỏ hoặc đang khóa nên không làm mịn.');
      return false;
    }
    selectedNodeIdsRef.current.clear();
    commitPolygons(next);
    onMessage(`Đã làm mịn biên ${count} polygon.`);
    return true;
  }, [commitPolygons, height, onMessage, width]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (props.readOnly) return;
      const target = event.target;
      if (target instanceof HTMLElement
          && target.matches('input, select, textarea, [contenteditable="true"]')) return;
      const labelKind = event.key === '1' ? 'wart' : event.key === '2' ? 'ridge' : null;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
        event.preventDefault();
        selectAllPolygons();
      } else if (event.key === 'Enter' && tool === 'cut') {
        event.preventDefault();
        applyCut();
      } else if (labelKind && !event.ctrlKey && !event.metaKey && !event.altKey && !event.repeat && tool === 'select') {
        event.preventDefault();
        updateSelectedPolygonLabel(nextLabel(polygonsRef.current, labelKind), labelKind);
      } else if ((event.key === 'Delete' || event.key === 'Backspace') && (tool === 'select' || tool === 'anchor')) {
        event.preventDefault();
        deleteSelection();
      } else if ((event.key === 'Delete' || event.key === 'Backspace') && tool === 'point') {
        event.preventDefault();
        deleteSelectedPoint();
      } else if (event.key === 'Enter' && isDraftTool(tool)) {
        event.preventDefault();
        // Paint (−): Enter kết thúc "như đang vẽ" = đường mở (cắt) (AD1, 2026-11-28).
        completePolygon({ closed: false });
      } else if (event.key === 'Escape') {
        if (!draftRef.current.nodes.length && pendingCutsRef.current.size) {
          pendingCutsRef.current = new Map();
          onMessage('Đã bỏ các đường cắt chờ.');
        }
        cancelCurrentPath();
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo(); else undo();
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [applyCut, cancelCurrentPath, completePolygon, deleteSelectedPoint, deleteSelection, onMessage, props.readOnly, redo, selectAllPolygons, tool, undo, updateSelectedPolygonLabel]);

  // Nhấn Shift khi đang vẽ (P/Paint): CHÈN ngay các điểm bám biên vào bản nháp, không hoàn tất mask (người dùng
  // xác nhận 2026-11-16: Shift = tự hoàn thiện đường viền, chỉ nhấp đúp lên điểm mới hoàn tất). Thả Shift giữ
  // nguyên các điểm đã chèn, chỉ dọn phần xem trước. Khi đang kéo một node trong Select, Shift bật/tắt neo + tự
  // hoàn thiện tại vị trí con trỏ cuối như cũ. Mất tiêu điểm cửa sổ (Alt+Tab) cũng dọn xem trước như thả Shift.
  useEffect(() => {
    if (props.readOnly) return;
    const clearPreview = () => {
      if (!draftAutofillRef.current) return;
      draftAutofillRef.current = null;
      renderDraft();
    };
    const onShift = (event: KeyboardEvent) => {
      if (event.key !== 'Shift' || event.repeat) return;
      const shift = event.type === 'keydown';
      const active = pointerRef.current;
      if (active?.mode === 'nodes' && tool === 'select' && active.lastPoint) {
        nodeDragRef.current(active, active.lastPoint, shift);
        return;
      }
      if (!isDraftTool(tool) || !draftRef.current.nodes.length) return;
      if (!shift) {
        clearPreview();
        return;
      }
      const draft = draftRef.current.nodes;
      const cursor = polygonCursorRef.current ?? { x: draft[draft.length - 1].x, y: draft[draft.length - 1].y };
      // Con trỏ chưa rời điểm cuối (hoặc nhấn lại tại chỗ): lõi trả NO_ROUTE, im lặng giữ bản nháp.
      insertAutoComplete(cursor, { quiet: true });
    };
    window.addEventListener('keydown', onShift);
    window.addEventListener('keyup', onShift);
    window.addEventListener('blur', clearPreview);
    return () => {
      window.removeEventListener('keydown', onShift);
      window.removeEventListener('keyup', onShift);
      window.removeEventListener('blur', clearPreview);
    };
  }, [insertAutoComplete, props.readOnly, renderDraft, tool]);

  const zoomAt = useCallback((factor: number, anchor: ImagePoint) => {
    viewRef.current = zoomViewAt(viewRef.current, factor, anchor);
    fittedRef.current = true;
    onZoomChange?.(viewRef.current.scale);
    renderView();
  }, [onZoomChange, renderView]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = stage.getBoundingClientRect();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
      if (event.shiftKey) {
        // Shift + con lăn cuộn ngang; Ctrl + Shift + con lăn cuộn dọc (người dùng xác nhận 2026-11-05).
        // Ctrl không kèm Shift vẫn là zoom (pinch trên touchpad gửi wheel có ctrlKey).
        const delta = (event.deltaY || event.deltaX) * unit;
        if (event.ctrlKey || event.metaKey) viewRef.current.y -= delta; else viewRef.current.x -= delta;
        renderView();
        return;
      }
      zoomAt(Math.exp(-event.deltaY * unit * 0.001), {
        x: event.clientX - rect.left, y: event.clientY - rect.top,
      });
    };
    stage.addEventListener('wheel', onWheel, { passive: false });
    return () => stage.removeEventListener('wheel', onWheel);
  }, [renderView, zoomAt]);

  useImperativeHandle(ref, () => ({
    // Annotation cũ lưu bằng nét brush (trước 2026-11-12): vector hóa một lần trước khi lưu để POLYGON_SET khớp
    // raster (see currentOperations). A failed or slow worker falls back to saving the raw operations.
    flushPendingEdits: async () => {
      const last = operationsRef.current.at(-1);
      if ((last?.type === 'BRUSH_ADD' || last?.type === 'BRUSH_ERASE') && vectorRevisionRef.current !== maskRevisionRef.current) {
        let timer = 0;
        await Promise.race([
          requestLatestVector(),
          new Promise<void>((resolve) => { timer = window.setTimeout(resolve, 15_000); }),
        ]);
        window.clearTimeout(timer);
      }
    },
    exportMask: async () => {
      if (!maskRef.current) throw new Error('Mask chưa sẵn sàng.');
      ensureMaskRaster();
      return toBlob(maskRef.current);
    },
    resetToPrediction: () => {
      if (props.readOnly) return;
      const prediction = ensurePrediction();
      const mask = maskRef.current;
      const tint = tintRef.current;
      if (!prediction || !mask || !tint) return;
      const context = mask.getContext('2d');
      pendingMaskPolygonsRef.current = null;
      context?.clearRect(0, 0, width, height);
      context?.drawImage(prediction, 0, 0);
      rebuildTint(mask, tint, POLYGON_FILL);
      invalidateMask();
      cancelCurrentPath();
      selectedNodeIdsRef.current.clear();
      selectedPolygonIdsRef.current.clear();
      maskRevisionRef.current += 1;
      vectorRevisionRef.current = -1;
      vectorStatusRef.current = 'DIRTY';
      vectorCacheRef.current = { revision: -1, status: 'DIRTY', polygons: [] };
      polygonsRef.current = [];
      polygonModeRef.current = false;
      operationsRef.current = [{ type: 'RESET_TO_PREDICTION' }];
      // Earlier polygon states no longer apply to the replaced raster.
      historyUndoRef.current = [];
      historyRedoRef.current = [];
      humanActionRef.current = 'MODIFIED';
      workerSyncedRef.current = false;
      render();
      notifyChange('MODIFIED', []);
      notifySelection();
      onMessage('Đã khôi phục mask ban đầu.');
    },
    acceptPrediction: () => {
      if (props.readOnly) return;
      const mask = maskRef.current;
      const prediction = ensurePrediction();
      if (mask && prediction) {
        const context = mask.getContext('2d');
        pendingMaskPolygonsRef.current = null;
        context?.clearRect(0, 0, width, height);
        context?.drawImage(prediction, 0, 0);
        if (tintRef.current) rebuildTint(mask, tintRef.current, POLYGON_FILL);
        invalidateMask();
      }
      cancelCurrentPath();
      polygonsRef.current = [];
      polygonModeRef.current = false;
      maskRevisionRef.current += 1;
      vectorRevisionRef.current = -1;
      vectorStatusRef.current = 'DIRTY';
      vectorCacheRef.current = { revision: -1, status: 'DIRTY', polygons: [] };
      operationsRef.current = [{ type: 'RESET_TO_PREDICTION' }];
      historyUndoRef.current = [];
      historyRedoRef.current = [];
      selectedNodeIdsRef.current.clear();
      selectedPolygonIdsRef.current.clear();
      humanActionRef.current = 'ACCEPTED';
      workerSyncedRef.current = false;
      render();
      notifyChange('ACCEPTED', []);
      notifySelection();
    },
    undo: () => { if (!props.readOnly) undo(); },
    redo: () => { if (!props.readOnly) redo(); },
    deleteSelectedPoint: () => { if (!props.readOnly) deleteSelectedPoint(); },
    deleteSelection: () => { if (!props.readOnly) deleteSelection(); },
    selectAllPolygons,
    clearAllPolygons,
    completePolygon: (options?: { closed?: boolean }) => !props.readOnly && completePolygon(options),
    cancelCurrentPath,
    beginPolygonEdit: () => props.readOnly ? 0 : beginPolygonEdit(),
    selectPolygon,
    toggleSelectedPolygonLock: () => !props.readOnly && toggleSelectedPolygonLock(),
    updateSelectedPolygonLabel: (label, kind) => !props.readOnly && updateSelectedPolygonLabel(label, kind),
    groupSelectedPolygons: () => !props.readOnly && groupSelectedPolygons(),
    smoothSelectedPolygons: () => !props.readOnly && smoothSelectedPolygons(),
    confirmNoBreakpoint: () => {
      if (props.readOnly) return;
      pointUndoRef.current.push(breakpointsRef.current.points.map((point) => ({ ...point })));
      pointRedoRef.current = [];
      selectedPointIdRef.current = null;
      breakpointsRef.current = { state: 'CONFIRMED_NONE', points: [] };
      render();
      notifyChange();
    },
    fit,
    zoomBy: (factor) => {
      const stage = stageRef.current;
      if (stage) zoomAt(factor, { x: stage.clientWidth / 2, y: stage.clientHeight / 2 });
    },
    panTo: (x, y) => {
      const stage = stageRef.current;
      if (!stage) return;
      const view = viewRef.current;
      viewRef.current = { scale: view.scale, x: stage.clientWidth / 2 - x * view.scale, y: stage.clientHeight / 2 - y * view.scale };
      fittedRef.current = true;
      renderView();
    },
  }), [clearAllPolygons, selectAllPolygons, beginPolygonEdit, cancelCurrentPath, completePolygon, deleteSelectedPoint, deleteSelection, ensureMaskRaster, ensurePrediction, fit, groupSelectedPolygons, height, invalidateMask, notifyChange, notifySelection, onMessage, props.readOnly, rebuildTint, redo, render, requestLatestVector, selectPolygon, smoothSelectedPolygons, toggleSelectedPolygonLock, undo, updateSelectedPolygonLabel, width, zoomAt, renderView]);

  return (
    <div className={`canvas-viewport tool-${tool}`} ref={viewportRef}>
      <div className="canvas-scroll-surface" ref={surfaceRef}>
        <canvas
          ref={stageRef}
          aria-label="Khung chỉnh sửa vùng chọn đa giác"
          tabIndex={0}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerLeave={onPointerLeave}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={onDoubleClick}
          onContextMenu={onContextMenu}
        />
        <canvas ref={maskLayerRef} className="raster-mask-layer" aria-hidden="true" />
        <canvas ref={vectorLayerRef} className="vector-layer" aria-hidden="true" />
        <canvas ref={draftLayerRef} className="draft-layer" aria-hidden="true" />
      </div>
      {(['h', 'v'] as const).map((axis) => (
        <div key={axis} ref={axis === 'h' ? horizontalBarRef : verticalBarRef} className={`canvas-scrollbar ${axis === 'h' ? 'horizontal' : 'vertical'}`}
          hidden aria-hidden="true" onPointerDown={(event) => onScrollTrackDown(event, axis)}>
          <div className="canvas-scrollbar-thumb" onPointerDown={(event) => onScrollThumbDown(event, axis)}
            onPointerMove={onScrollThumbMove} onPointerUp={onScrollThumbUp} onPointerCancel={onScrollThumbUp} />
        </div>
      ))}
    </div>
  );
});

export default EditorCanvas;
