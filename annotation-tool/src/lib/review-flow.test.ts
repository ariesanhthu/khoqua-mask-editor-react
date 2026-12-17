import { describe, expect, it } from 'vitest';
import { fileQueryParams } from './home-filters';
import { isTypingTarget, nextReviewQuery, pickNextReviewFile, REVIEW_SHORTCUTS, reviewShortcutAction } from './review-flow';

/**
 * Luồng duyệt ở /review và tab Review của editor (người dùng xác nhận 2026-12-01: "/review là chỗ duyệt chính",
 * tab Review theo cùng luật): phạm vi ảnh kế tiếp và phím tắt.
 */
const key = (value: string, extra: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; repeat: boolean }> = {}) => ({
  key: value, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, ...extra,
});

describe('nextReviewQuery', () => {
  it('cùng phạm vi với tab Cần review ở Home (grouped=1) và chỉ lấy ảnh không ai đang mở', () => {
    expect(nextReviewQuery()).toEqual({ annotationState: 'REVIEW', lockState: 'AVAILABLE', grouped: '1', page: '1', pageSize: '100' });
  });

  it('khớp bộ lọc trạng thái + grouped của danh sách Cần review ở Home', () => {
    const home = fileQueryParams({ groupId: null, filter: 'ALL', overview: 'REVIEW', page: 1, pageSize: 20, search: '' });
    expect(nextReviewQuery()).toMatchObject({ annotationState: home?.annotationState, grouped: home?.grouped });
  });
});

describe('pickNextReviewFile', () => {
  const items = [
    { id: 'a', assetState: 'READY' },
    { id: 'b', assetState: 'ERROR' },
    { id: 'c', assetState: 'READY' },
  ];

  it('bỏ ảnh đang xem và ảnh lỗi asset, giữ thứ tự server', () => {
    expect(pickNextReviewFile(items, 'a')).toBe('c');
    expect(pickNextReviewFile(items, 'x')).toBe('a');
  });

  it('không còn ảnh nào thì trả null', () => {
    expect(pickNextReviewFile([{ id: 'a', assetState: 'READY' }], 'a')).toBeNull();
    expect(pickNextReviewFile([], 'a')).toBeNull();
  });
});

describe('reviewShortcutAction', () => {
  it('A / R / N / O, không phân biệt hoa thường', () => {
    expect(reviewShortcutAction(key('a'))).toBe('approveNext');
    expect(reviewShortcutAction(key('A', { shiftKey: true }))).toBe('approveNext');
    expect(reviewShortcutAction(key('r'))).toBe('reject');
    expect(reviewShortcutAction(key('n'))).toBe('next');
    expect(reviewShortcutAction(key('o'))).toBe('toggleOverlay');
  });

  it('bỏ qua phím có Ctrl / Cmd / Alt (Ctrl+R tải lại trang, Ctrl+A chọn hết) và phím lặp khi giữ', () => {
    expect(reviewShortcutAction(key('r', { ctrlKey: true }))).toBeNull();
    expect(reviewShortcutAction(key('a', { metaKey: true }))).toBeNull();
    expect(reviewShortcutAction(key('n', { altKey: true }))).toBeNull();
    expect(reviewShortcutAction(key('a', { repeat: true }))).toBeNull();
  });

  it('phím khác không làm gì', () => {
    for (const value of ['v', 'p', 'b', '1', 'Enter', 'Escape', ' ']) expect(reviewShortcutAction(key(value))).toBeNull();
  });

  it('bảng phím hiển thị trên giao diện khớp với hàm xử lý', () => {
    for (const shortcut of REVIEW_SHORTCUTS) expect(reviewShortcutAction(key(shortcut.key.toLowerCase()))).toBe(shortcut.action);
    expect(new Set(REVIEW_SHORTCUTS.map((shortcut) => shortcut.key)).size).toBe(REVIEW_SHORTCUTS.length);
  });
});

describe('isTypingTarget', () => {
  it('ô nhập, ô chọn, vùng soạn thảo: không bắt phím tắt', () => {
    expect(isTypingTarget({ tagName: 'INPUT' })).toBe(true);
    expect(isTypingTarget({ tagName: 'textarea' })).toBe(true);
    expect(isTypingTarget({ tagName: 'SELECT' })).toBe(true);
    expect(isTypingTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
  });

  it('nút, canvas, body: vẫn bắt phím tắt', () => {
    expect(isTypingTarget({ tagName: 'BUTTON' })).toBe(false);
    expect(isTypingTarget({ tagName: 'CANVAS' })).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});
