/**
 * Luồng duyệt dùng chung cho trang `/review/:id` và tab Review của editor (người dùng xác nhận 2026-12-01:
 * "/review là chỗ duyệt chính", tab Review theo cùng luật). Hàm thuần, không gọi API.
 */

/**
 * Query `GET /api/projects/:id/files` tìm ảnh Cần review kế tiếp: cùng phạm vi với tab "Cần review" ở Home
 * (`grouped=1`, xem `home-filters.ts`), nên ADMIN không bị đưa sang ảnh chưa phân nhóm không có trên Home.
 * Chỉ ảnh không ai đang mở (`lockState=AVAILABLE`); quyền xem vẫn do server áp `FILE_ACCESS_SQL`.
 */
export function nextReviewQuery(): Record<string, string> {
  return { annotationState: 'REVIEW', lockState: 'AVAILABLE', grouped: '1', page: '1', pageSize: '100' };
}

/** Ảnh kế tiếp theo thứ tự server: bỏ ảnh đang xem và ảnh lỗi asset. Không còn thì `null`. */
export function pickNextReviewFile(items: ReadonlyArray<{ id: string; assetState: string }>, currentId: string): string | null {
  return items.find((file) => file.id !== currentId && file.assetState === 'READY')?.id ?? null;
}

export type ReviewShortcutAction = 'approveNext' | 'reject' | 'next' | 'toggleOverlay';

/** Phím tắt trang `/review` (2026-12-01). Hiện trên giao diện từ chính bảng này. */
export const REVIEW_SHORTCUTS: ReadonlyArray<{ key: string; action: ReviewShortcutAction; label: string }> = [
  { key: 'A', action: 'approveNext', label: 'Đạt & Tiếp theo' },
  { key: 'R', action: 'reject', label: 'Cần sửa' },
  { key: 'N', action: 'next', label: 'Ảnh cần duyệt tiếp theo' },
  { key: 'O', action: 'toggleOverlay', label: 'Bật/tắt lớp phủ' },
];

const ACTION_BY_KEY = new Map(REVIEW_SHORTCUTS.map((shortcut) => [shortcut.key.toLowerCase(), shortcut.action]));

/**
 * Phím → hành động. Bỏ qua phím kèm Ctrl/Cmd/Alt (Ctrl+R tải lại trang, Ctrl+A chọn hết…) và phím lặp khi giữ,
 * để giữ một phím không gửi nhiều kết luận. Shift/Caps Lock vẫn nhận.
 */
export function reviewShortcutAction(event: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; repeat: boolean }): ReviewShortcutAction | null {
  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return null;
  return ACTION_BY_KEY.get(event.key.toLowerCase()) ?? null;
}

/** Đang gõ trong ô nhập/ô chọn/vùng soạn thảo (kể cả thanh trượt độ mờ) thì không bắt phím tắt. */
export function isTypingTarget(target: { tagName?: string; isContentEditable?: boolean } | null | undefined): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName?.toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}
