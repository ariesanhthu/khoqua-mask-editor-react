/**
 * Hiển thị "người làm" của ảnh và của nhóm (người dùng xác nhận 2026-11-28, D1 trong PLAN_20261128).
 *
 * Quyền vẫn CỘNG DỒN (access-service.ts): người được giao cả nhóm thấy mọi ảnh của nhóm, người được giao riêng thấy
 * đúng ảnh đó. Trước đây thẻ nhóm chỉ đọc phân công nhóm và thẻ ảnh chỉ đọc phân công riêng, nên bỏ giao nhóm thì thẻ
 * nhóm "trống" dù còn ảnh giao riêng, và ảnh giao qua nhóm ghi "Chưa giao riêng". Hàm ở đây gộp hai nguồn khi vẽ.
 * Hàm thuần, chạy ở trình duyệt (không import server).
 *
 * Cập nhật 2026-12-01 (người dùng xác nhận): ảnh đã được làm (Bản nháp, Cần review, Hoàn thành) hiện **người lưu/nộp
 * mask gần nhất** (`FileListItem.labeledBy`); ảnh Chưa làm hiện người được giao. Chip "Chưa có người làm" chỉ hiện khi
 * ảnh Chưa làm VÀ không có ai được giao.
 */

import type { AnnotationState } from '@/types';

export interface Person { userId: string; displayName: string }

export type WorkerTone = 'frame' | 'group' | 'none' | 'self' | 'labeled';

export interface FileWorkers {
  tone: WorkerTone;
  /** Chữ trên chip (nguồn phân công). */
  chip: string;
  /** Tên người làm cạnh chip; rỗng khi chip đã đủ nghĩa. */
  names: string;
  /** Dòng phụ giải thích hệ quả của quyền cộng dồn. */
  note?: string;
}

const MAX_NAMES = 3;

/** "An, Bình, Chi +2" khi quá 3 tên. */
export function formatNames(people: Person[], max = MAX_NAMES): string {
  const shown = people.slice(0, max).map((person) => person.displayName).join(', ');
  return people.length > max ? `${shown} +${people.length - max}` : shown;
}

/**
 * Người làm của một ảnh. `state`: trạng thái ảnh; `labeledBy`: người lưu/nộp mask gần nhất; `frame`: người được giao
 * riêng (tối đa một); `group`: người được giao cả nhóm chứa ảnh (chỉ ADMIN có dữ liệu này). Trả null khi không có gì
 * cần hiện cho người xem.
 */
export function describeFileWorkers({ state, labeledBy, frame, group, viewerId, isAdmin }: {
  state: AnnotationState;
  labeledBy?: Person;
  frame?: Person;
  group: Person[];
  viewerId: string;
  isAdmin: boolean;
}): FileWorkers | null {
  if (state === 'UNSTARTED') return describeAssignees({ frame, group, viewerId, isAdmin });
  if (labeledBy) {
    const names = labeledBy.userId === viewerId ? 'Bạn' : labeledBy.displayName;
    return { tone: 'labeled', chip: 'Người làm', names, ...assignmentNote({ labeledBy, frame, group, viewerId, isAdmin }) };
  }
  // Ảnh đã làm nhưng không biết người lưu (dữ liệu cũ, tài khoản đã xóa): vẫn hiện phân công, không bao giờ báo
  // "Chưa có người làm" vì ảnh đã có người làm.
  const assignees = describeAssignees({ frame, group, viewerId, isAdmin });
  return assignees?.tone === 'none' ? null : assignees;
}

/**
 * Dòng phụ cho ảnh đã làm: người được giao khác người label (ADMIN cần thấy để bỏ giao/giao lại). Không lặp lại khi
 * chính người label là người được giao.
 */
function assignmentNote({ labeledBy, frame, group, viewerId, isAdmin }: {
  labeledBy: Person; frame?: Person; group: Person[]; viewerId: string; isAdmin: boolean;
}): { note?: string } {
  if (frame) {
    if (frame.userId === labeledBy.userId) return {};
    return { note: frame.userId === viewerId ? 'Giao riêng cho bạn' : `Giao riêng: ${frame.displayName}` };
  }
  if (isAdmin && group.length && !group.some((person) => person.userId === labeledBy.userId)) {
    return { note: `Cả nhóm: ${formatNames(group)}` };
  }
  return {};
}

/** Người được giao (ảnh Chưa làm, hoặc ảnh đã làm mà không biết người label). */
function describeAssignees({ frame, group, viewerId, isAdmin }: {
  frame?: Person; group: Person[]; viewerId: string; isAdmin: boolean;
}): FileWorkers | null {
  if (isAdmin) {
    if (frame) {
      return group.length
        ? { tone: 'frame', chip: 'Giao riêng', names: frame.displayName, note: `Cả nhóm: ${formatNames(group)} (vẫn thấy ảnh)` }
        : { tone: 'frame', chip: 'Giao riêng', names: frame.displayName };
    }
    if (group.length) return { tone: 'group', chip: 'Cả nhóm', names: formatNames(group) };
    return { tone: 'none', chip: 'Chưa có người làm', names: '' };
  }
  if (!frame) return null;
  if (frame.userId === viewerId) return { tone: 'self', chip: 'Giao riêng cho bạn', names: '' };
  // Người khác vẫn thấy ảnh qua phân công nhóm (cộng dồn) nhưng "Làm ảnh tiếp theo" bỏ qua ảnh này.
  return { tone: 'frame', chip: 'Giao riêng', names: frame.displayName, note: 'Không nằm trong Làm ảnh tiếp theo của bạn' };
}

/** Tóm tắt phân công của một nhóm (ADMIN): dòng "Cả nhóm" và dòng "Giao riêng" kèm số ảnh mỗi người. */
export function describeGroupAssignment({ assignees, frameAssignees = [] }: {
  assignees: Person[];
  frameAssignees?: Array<Person & { files: number }>;
}): { group: string; frame: string | null; empty: boolean } {
  return {
    group: assignees.length ? formatNames(assignees) : 'chưa giao',
    frame: frameAssignees.length
      ? frameAssignees.map((person) => `${person.displayName} · ${person.files} ảnh`).join(', ')
      : null,
    empty: !assignees.length && !frameAssignees.length,
  };
}
