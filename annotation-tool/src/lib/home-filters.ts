/**
 * Query `GET /api/projects/:id/files` cho danh sách ảnh ở Home. Hai chế độ:
 * - trong một nhóm: bộ lọc Tất cả / Cần làm / Bản nháp / Cần review / Hoàn thành / Đang được mở (2026-10-25, 2026-11-17);
 * - trang tổng quan: tab toàn dự án Cần review / Hoàn thành (người dùng xác nhận 2026-11-28, D3 trong PLAN_20261128),
 *   chỉ ảnh đã thuộc nhóm (`grouped=1`) để danh sách khớp số đếm cộng từ các thẻ nhóm.
 * Trả null khi không cần tải danh sách (tổng quan "Theo nhóm", không tìm kiếm). Hàm thuần.
 */

export type HomeFilter = 'ALL' | 'TODO' | 'DRAFT' | 'REVIEW' | 'DONE' | 'LOCKED';
export type HomeOverview = 'groups' | 'REVIEW' | 'DONE';

export function fileQueryParams({ groupId, filter, overview, page, pageSize, search }: {
  groupId: string | null;
  filter: HomeFilter;
  overview: HomeOverview;
  page: number;
  pageSize: number;
  search: string;
}): Record<string, string> | null {
  const query = search.trim();
  const params: Record<string, string> = { page: String(page), pageSize: String(pageSize) };
  if (groupId) {
    params.groupId = groupId;
    if (filter === 'TODO') params.annotationState = 'UNSTARTED,DRAFT';
    if (filter === 'DRAFT' || filter === 'REVIEW' || filter === 'DONE') params.annotationState = filter;
    if (filter === 'LOCKED') params.lockState = 'LOCKED';
  } else if (overview !== 'groups') {
    params.annotationState = overview;
    params.grouped = '1';
  } else if (!query) {
    return null;
  }
  if (query) params.search = query;
  return params;
}

const FILTER_NOUNS: Record<Exclude<HomeFilter, 'ALL'>, string> = {
  TODO: 'cần làm', DRAFT: 'bản nháp', REVIEW: 'cần review', DONE: 'hoàn thành', LOCKED: 'đang được mở',
};

/** Gợi ý trong ô tìm theo tab đang chọn (2026-12-01), để người dùng biết đang tìm trong phạm vi nào. */
export function searchPlaceholder({ groupId, filter, overview }: {
  groupId: string | null;
  filter: HomeFilter;
  overview: HomeOverview;
}): string {
  if (groupId) return filter === 'ALL' ? 'Tìm trong nhóm, ví dụ 8582_01…' : `Tìm ảnh ${FILTER_NOUNS[filter]} trong nhóm…`;
  if (overview === 'REVIEW') return 'Tìm ảnh cần review, ví dụ 8582_01…';
  if (overview === 'DONE') return 'Tìm ảnh hoàn thành, ví dụ 8582_01…';
  return 'Tìm trong mọi nhóm, ví dụ 8582_01…';
}

/**
 * Thanh tiến độ hai đoạn ở Home (2026-12-01): Hoàn thành (DONE) rồi Cần review (REVIEW), theo phần trăm của tổng.
 * Làm tròn từng đoạn nhưng tổng không vượt 100. Hàm thuần.
 */
export function progressSegments({ done, review, total }: { done: number; review: number; total: number }): {
  done: number; review: number; text: string;
} {
  if (total <= 0) return { done: 0, review: 0, text: 'Chưa có ảnh' };
  const donePercent = Math.min(100, Math.round((done / total) * 100));
  const reviewPercent = Math.min(100 - donePercent, Math.round((review / total) * 100));
  return { done: donePercent, review: reviewPercent, text: `${done} hoàn thành, ${review} cần review trên ${total} ảnh` };
}
