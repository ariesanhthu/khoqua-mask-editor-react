// ─── Enums & Literals ───────────────────────────────────

export type UserRole = 'ADMIN' | 'ANNOTATOR' | 'REVIEWER';
/**
 * Trạng thái ảnh. `REVIEW` (người dùng xác nhận 2026-11-17): người gán nhãn bấm Hoàn tất thì ảnh sang "Cần review";
 * chỉ khi được duyệt Đạt mới thành `DONE` (Hoàn thành). Duyệt theo ẢNH, không lưu quyết định từng mask.
 */
export type AnnotationState = 'UNSTARTED' | 'DRAFT' | 'REVIEW' | 'DONE';
export type HumanAction = 'UNTOUCHED' | 'ACCEPTED' | 'MODIFIED';
export type BreakpointState = 'NOT_ANNOTATED' | 'ANNOTATED' | 'CONFIRMED_NONE';
export type AnnotationStatus = 'DRAFT' | 'REVIEW' | 'DONE';
export type ReviewDecision = 'APPROVE' | 'REJECT';
export type SyncState = 'SYNCED' | 'DIRTY' | 'SYNCING' | 'CONFLICT';
export type SessionCloseReason = 'DONE' | 'SWITCH_FILE' | 'EXPLICIT_RELEASE' | 'LOCK_EXPIRED' | 'UNKNOWN';

export type ErrorCode =
  | 'FILE_LOCKED' | 'LOCK_LOST' | 'REVISION_CONFLICT'
  | 'INVALID_ANNOTATION' | 'ASSET_NOT_FOUND' | 'DRIVE_SYNC_ERROR'
  | 'FILE_NOT_FOUND' | 'UNAUTHORIZED' | 'FORBIDDEN' | 'INVALID_DATASET'
  // Duyệt theo ảnh (POST /api/files/:id/review, 2026-11-17).
  | 'INVALID_REVIEW' | 'NOT_IN_REVIEW'
  // Client-side: a non-JSON response (e.g. the platform's plain-text 413).
  | 'UNKNOWN';

export type LockState =
  | { state: 'AVAILABLE' }
  | { state: 'LOCKED'; userId: string; displayName: string; expiresAt: string };

// ─── Annotation Payloads ────────────────────────────────

export interface BreakpointPoint {
  id: string;
  x: number;
  y: number;
}

export interface PolygonNode {
  id: string;
  x: number;
  y: number;
  isAnchor?: boolean;
}

export interface AnnotationPolygonMeta {
  semantic?: 'main_flesh_band' | 'wart_flesh' | string;
  mainGroupId?: string | number;
  wartId?: string | number;
  fragmentIndex?: number;
  corridorId?: string | number;
  primitiveId?: string | number;
  source?: 'model' | 'human';
  locked?: boolean;
}

export interface AnnotationPolygon {
  id: string;
  label: string;
  nodes: PolygonNode[];
  holes?: PolygonNode[][];
  meta?: AnnotationPolygonMeta;
}

export interface SegmentationAnnotation {
  wartPoints?: BreakpointAnnotation;
  sourcePredictionDriveFileId: string;
  humanAction: HumanAction;
  maskStorageKey?: string;
  maskOperations?: MaskOperation[];
}

export interface BreakpointAnnotation {
  state: BreakpointState;
  points: BreakpointPoint[];
}

export interface Annotation {
  datasetFileId: string;
  revision: number;
  segmentation: SegmentationAnnotation;
  breakpoints: BreakpointAnnotation;
  lastEditedBy: string;
  updatedAt: string;
  status: AnnotationStatus;
}

// ─── API DTOs ───────────────────────────────────────────

export interface FileListItem {
  id: string;
  externalKey: string;
  thumbnailUrl?: string;
  annotationState: AnnotationState;
  assetState: 'READY' | 'ERROR';
  lock: LockState;
  assignment?: { userId: string; displayName: string };
  group?: { id: string; name: string };
  /**
   * Người lưu hoặc nộp mask gần nhất (`annotations.last_edited_by`, 2026-12-01). Không có khi ảnh chưa có annotation
   * hoặc tài khoản không còn. Duyệt Đạt/Cần sửa không đổi người này. Chỉ để hiển thị, không ảnh hưởng quyền.
   */
  labeledBy?: { userId: string; displayName: string };
  latestRevision: number;
  latestVersionNumber: number;
}

export interface FileGroupSummary {
  id: string;
  name: string;
  total: number;
  unstarted: number;
  draft: number;
  /** Ảnh đã Hoàn tất gán nhãn, đang chờ duyệt (2026-11-17). */
  review: number;
  done: number;
  /** Ảnh đang có phiên giữ khóa chỉnh sửa. */
  locked: number;
  /** Chỉ trả cho ADMIN. */
  assignees: Array<{ userId: string; displayName: string }>;
  /**
   * Người được giao riêng ảnh trong nhóm, kèm số ảnh (2026-11-28, để thẻ nhóm không "trống" khi bỏ giao cả nhóm).
   * Chỉ ADMIN nhận trường này; người khác và dữ liệu cũ không có.
   */
  frameAssignees?: Array<{ userId: string; displayName: string; files: number }>;
}

/**
 * Tiến độ một người trong dự án (2026-12-03, dashboard Tiến độ, chỉ ADMIN). `total` và các trạng thái đếm phần việc
 * của người đó: ảnh giao riêng + ảnh của nhóm được giao, trừ ảnh đã giao riêng cho người khác.
 */
export interface PersonProgress {
  userId: string;
  displayName: string;
  role: UserRole;
  /** Số nhóm được giao cả nhóm trong dự án. */
  groups: number;
  /** Số ảnh được giao riêng trong dự án. */
  frames: number;
  total: number;
  unstarted: number;
  draft: number;
  review: number;
  done: number;
  /** Ảnh trong phần việc cũng thuộc phần việc của người khác (nhóm giao cho nhiều người). */
  shared: number;
  /** Ảnh mà người này là người lưu/nộp mask gần nhất, trong toàn dự án. */
  labeled: number;
  lastSavedAt: string | null;
  /** Ảnh người này đang mở (giữ khóa còn hạn). */
  locked: number;
}

export interface ProjectPeopleProgress {
  people: PersonProgress[];
  generatedAt: string;
}

export interface FileGroupList {
  groups: FileGroupSummary[];
  /** Số ảnh chưa thuộc nhóm nào; luôn 0 với người không phải ADMIN. */
  ungrouped: number;
}

export interface UserSummary {
  id: string;
  displayName: string;
  email: string | null;
  role: UserRole;
  createdAt: string;
}

export interface DatasetImportResult {
  fileId: string;
  externalKey: string;
  groupId: string;
  groupName: string;
  created: boolean;
}

export interface PaginatedResponse<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface LockAcquireResponse {
  sessionId: string;
  lockToken: string;
  expiresAt: string;
  baseRevision: number;
  /** true khi khóa vừa được lấy từ một phiên khác của chính tài khoản này (tab/thiết bị khác). */
  takenOver?: boolean;
}

export interface HeartbeatResponse {
  expiresAt: string;
}

export interface EditorBootstrap {
  file: { id: string; projectId: string; externalKey: string; width: number; height: number };
  assets: { imageUrl: string; predictionMaskUrl: string; currentMaskUrl?: string };
  annotation: Annotation | null;
  prelabelOperations?: MaskOperation[];
  readOnly: boolean;
  lockedBy?: string;
  /** Khóa thuộc chính tài khoản đang xem nhưng ở phiên khác: có thể nhận lại quyền sửa. */
  lockedBySelf?: boolean;
  lock: { sessionId: string; lockToken: string; expiresAt: string } | null;
}

export interface SaveDraftRequest {
  baseRevision: number;
  segmentation: { wartPoints?: BreakpointAnnotation; humanAction: HumanAction; maskUploadRef?: string; maskOperations?: MaskOperation[] };
  breakpoints: BreakpointAnnotation;
  /** Ghi thành version mới, không gộp vào version mới nhất (giữ bản của mình sau xung đột). */
  newVersion?: boolean;
}

export interface SaveDraftResponse {
  revision: number;
  savedAt: string;
}

export interface DoneRequest {
  baseRevision: number;
  annotation: {
    segmentation: { wartPoints?: BreakpointAnnotation; humanAction: HumanAction; maskUploadRef?: string; maskOperations?: MaskOperation[] };
    breakpoints: BreakpointAnnotation;
  };
}

export interface DoneResponse {
  revision: number;
  versionNumber: number;
  /** Hoàn tất gán nhãn đưa ảnh sang Cần review, không phải Hoàn thành (2026-11-17). */
  annotationState: 'REVIEW';
  lockState: 'AVAILABLE';
}

export interface ApiError {
  code: ErrorCode;
  message: string;
  [key: string]: unknown;
}

export interface CurrentUser {
  id: string;
  displayName: string;
  role: UserRole;
}

export interface ProjectSummary {
  id: string;
  name: string;
  driveFolderId: string;
  exportDriveFolderId: string;
  createdAt: string;
  updatedAt: string;
}

// ─── Mask Operations (Client) ───────────────────────────

export interface BrushOperation {
  id: string;
  revision: number;
  type: 'BRUSH_ADD' | 'BRUSH_ERASE';
  radius: number;
  points: Array<{ x: number; y: number }>;
  bounds: { left: number; top: number; right: number; bottom: number };
}

export interface RasterMaskState {
  revision: number;
  operations: BrushOperation[];
  dirty: boolean;
}

export interface VectorCache {
  revision: number;
  status: 'EMPTY' | 'DIRTY' | 'VECTORING' | 'READY';
  polygons: AnnotationPolygon[];
}

export type MaskOperation =
  | BrushOperation
  | { type: 'POLYGON_SET'; polygons: AnnotationPolygon[] }
  | { type: 'RESET_TO_PREDICTION' };

// ─── Local Draft (IndexedDB) ────────────────────────────

export interface LocalDraft {
  key: string;
  projectId: string;
  fileId: string;
  userId: string;
  baseServerRevision: number;
  coordinateSpace?: { width: number; height: number; imageUrl: string };
  humanAction: HumanAction;
  wartPoints?: BreakpointAnnotation;
  maskSnapshotBlob?: Blob;
  maskOperations?: MaskOperation[];
  breakpoints: BreakpointAnnotation;
  updatedAt: number;
  syncState: SyncState;
}
