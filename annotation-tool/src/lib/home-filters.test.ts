import { describe, expect, it } from 'vitest';
import { fileQueryParams, progressSegments, searchPlaceholder } from './home-filters';

/**
 * Query danh sách ảnh ở Home: lọc trong một nhóm (như trước 2026-11-28) và tab toàn dự án Cần review / Hoàn thành
 * (người dùng xác nhận 2026-11-28, D3 trong PLAN_20261128).
 */
const base = { page: 2, pageSize: 20, search: '', overview: 'groups' as const, filter: 'ALL' as const };

describe('fileQueryParams', () => {
  it('trang tổng quan "Theo nhóm" không tìm kiếm thì không tải danh sách ảnh', () => {
    expect(fileQueryParams({ ...base, groupId: null })).toBeNull();
  });

  it('tìm kiếm ở tổng quan "Theo nhóm": mọi nhóm, không lọc trạng thái', () => {
    expect(fileQueryParams({ ...base, groupId: null, search: ' 8582 ' })).toEqual({ page: '2', pageSize: '20', search: '8582' });
  });

  it('trong nhóm giữ đúng cách lọc cũ', () => {
    expect(fileQueryParams({ ...base, groupId: 'g1' })).toEqual({ page: '2', pageSize: '20', groupId: 'g1' });
    expect(fileQueryParams({ ...base, groupId: 'g1', filter: 'TODO' })).toMatchObject({ annotationState: 'UNSTARTED,DRAFT' });
    expect(fileQueryParams({ ...base, groupId: 'g1', filter: 'REVIEW' })).toMatchObject({ annotationState: 'REVIEW' });
    expect(fileQueryParams({ ...base, groupId: 'g1', filter: 'LOCKED' })).toEqual({ page: '2', pageSize: '20', groupId: 'g1', lockState: 'LOCKED' });
    expect(fileQueryParams({ ...base, groupId: 'g1', search: 'x' })).toMatchObject({ groupId: 'g1', search: 'x' });
  });

  it('trong nhóm thì tab toàn dự án không áp dụng', () => {
    expect(fileQueryParams({ ...base, groupId: 'g1', overview: 'REVIEW' })).toEqual({ page: '2', pageSize: '20', groupId: 'g1' });
  });

  it('tab toàn dự án: lọc trạng thái, chỉ ảnh đã có nhóm (khớp số đếm cộng từ các nhóm), giữ tìm kiếm', () => {
    expect(fileQueryParams({ ...base, groupId: null, overview: 'REVIEW' }))
      .toEqual({ page: '2', pageSize: '20', annotationState: 'REVIEW', grouped: '1' });
    expect(fileQueryParams({ ...base, groupId: null, overview: 'DONE', search: '01' }))
      .toEqual({ page: '2', pageSize: '20', annotationState: 'DONE', grouped: '1', search: '01' });
  });
});


describe('searchPlaceholder (2026-12-01): gợi ý theo tab đang chọn', () => {
  it('trang tổng quan theo tab', () => {
    expect(searchPlaceholder({ groupId: null, filter: 'ALL', overview: 'groups' })).toBe('Tìm trong mọi nhóm, ví dụ 8582_01…');
    expect(searchPlaceholder({ groupId: null, filter: 'ALL', overview: 'REVIEW' })).toBe('Tìm ảnh cần review, ví dụ 8582_01…');
    expect(searchPlaceholder({ groupId: null, filter: 'ALL', overview: 'DONE' })).toBe('Tìm ảnh hoàn thành, ví dụ 8582_01…');
  });

  it('trong nhóm theo bộ lọc; tab toàn dự án không ảnh hưởng', () => {
    expect(searchPlaceholder({ groupId: 'g1', filter: 'ALL', overview: 'DONE' })).toBe('Tìm trong nhóm, ví dụ 8582_01…');
    expect(searchPlaceholder({ groupId: 'g1', filter: 'DRAFT', overview: 'groups' })).toBe('Tìm ảnh bản nháp trong nhóm…');
    expect(searchPlaceholder({ groupId: 'g1', filter: 'LOCKED', overview: 'groups' })).toBe('Tìm ảnh đang được mở trong nhóm…');
  });
});

describe('progressSegments (2026-12-01): Hoàn thành + Cần review', () => {
  it('hai đoạn theo phần trăm của tổng, kèm mô tả cho trình đọc màn hình', () => {
    expect(progressSegments({ done: 2, review: 3, total: 23 })).toEqual({ done: 9, review: 13, text: '2 hoàn thành, 3 cần review trên 23 ảnh' });
    expect(progressSegments({ done: 8, review: 0, total: 8 })).toMatchObject({ done: 100, review: 0 });
  });

  it('làm tròn không làm tổng vượt 100; nhóm rỗng không chia cho 0', () => {
    const { done, review } = progressSegments({ done: 2, review: 1, total: 3 });
    expect(done + review).toBeLessThanOrEqual(100);
    expect(progressSegments({ done: 0, review: 0, total: 0 })).toEqual({ done: 0, review: 0, text: 'Chưa có ảnh' });
  });
});
