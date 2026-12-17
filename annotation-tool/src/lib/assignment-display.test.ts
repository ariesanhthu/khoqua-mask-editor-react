import { describe, expect, it } from 'vitest';
import { describeFileWorkers, describeGroupAssignment, formatNames } from './assignment-display';

/**
 * Hiển thị "người làm" (người dùng xác nhận 2026-11-28, D1 trong PLAN_20261128): quyền vẫn cộng dồn (nhóm ∨ ảnh),
 * chỉ gộp hai nguồn khi vẽ. Bảng quy tắc ở PLAN_20261128 §4.1.
 */
const an = { userId: 'an', displayName: 'An' };
const binh = { userId: 'binh', displayName: 'Bình' };
const chi = { userId: 'chi', displayName: 'Chi' };
const dung = { userId: 'dung', displayName: 'Dũng' };
const em = { userId: 'em', displayName: 'Em' };

describe('formatNames', () => {
  it('quá 3 tên thì rút gọn +N', () => {
    expect(formatNames([an, binh])).toBe('An, Bình');
    expect(formatNames([an, binh, chi, dung, em])).toBe('An, Bình, Chi +2');
    expect(formatNames([])).toBe('');
  });
});

describe('describeFileWorkers: ảnh Chưa làm hiện người được giao', () => {
  it('ADMIN, ảnh giao riêng: tên người giao riêng là dòng chính, người được giao cả nhóm là dòng phụ', () => {
    expect(describeFileWorkers({ state: 'UNSTARTED', frame: binh, group: [an], viewerId: 'admin', isAdmin: true }))
      .toEqual({ tone: 'frame', chip: 'Giao riêng', names: 'Bình', note: 'Cả nhóm: An (vẫn thấy ảnh)' });
  });

  it('ADMIN, ảnh giao riêng trong nhóm chưa giao ai: không có dòng phụ', () => {
    expect(describeFileWorkers({ state: 'UNSTARTED', frame: binh, group: [], viewerId: 'admin', isAdmin: true }))
      .toEqual({ tone: 'frame', chip: 'Giao riêng', names: 'Bình' });
  });

  it('ADMIN, ảnh chỉ được giao qua nhóm: hiện người được giao cả nhóm (không còn "Chưa giao riêng")', () => {
    expect(describeFileWorkers({ state: 'UNSTARTED', group: [an, chi], viewerId: 'admin', isAdmin: true }))
      .toEqual({ tone: 'group', chip: 'Cả nhóm', names: 'An, Chi' });
  });

  it('ADMIN, không ai được giao: báo rõ chưa có người làm', () => {
    expect(describeFileWorkers({ state: 'UNSTARTED', group: [], viewerId: 'admin', isAdmin: true }))
      .toEqual({ tone: 'none', chip: 'Chưa có người làm', names: '' });
  });

  it('người khác: ảnh giao riêng cho chính mình', () => {
    expect(describeFileWorkers({ state: 'UNSTARTED', frame: an, group: [], viewerId: 'an', isAdmin: false }))
      .toEqual({ tone: 'self', chip: 'Giao riêng cho bạn', names: '' });
  });

  it('người khác: ảnh giao riêng cho người khác (vẫn thấy qua nhóm) kèm giải thích Làm ảnh tiếp theo', () => {
    expect(describeFileWorkers({ state: 'UNSTARTED', frame: binh, group: [], viewerId: 'an', isAdmin: false }))
      .toEqual({ tone: 'frame', chip: 'Giao riêng', names: 'Bình', note: 'Không nằm trong Làm ảnh tiếp theo của bạn' });
  });

  it('người khác: ảnh chỉ giao qua nhóm thì không hiện gì', () => {
    expect(describeFileWorkers({ state: 'UNSTARTED', group: [], viewerId: 'an', isAdmin: false })).toBeNull();
  });
});

/**
 * Người dùng xác nhận 2026-12-01: ảnh đã làm (DRAFT/REVIEW/DONE) hiện người lưu/nộp mask gần nhất (`labeledBy`);
 * "Chưa có người làm" chỉ khi ảnh Chưa làm VÀ không ai được giao (trước đây chip này hiện cả trên ảnh DONE).
 */
describe('describeFileWorkers: ảnh đã làm hiện người label', () => {
  it.each(['DRAFT', 'REVIEW', 'DONE'] as const)('%s, ADMIN, không ai được giao: hiện người label, không phải "Chưa có người làm"', (state) => {
    expect(describeFileWorkers({ state, labeledBy: binh, group: [], viewerId: 'admin', isAdmin: true }))
      .toEqual({ tone: 'labeled', chip: 'Người làm', names: 'Bình' });
  });

  it('người label cũng là người được giao: không lặp dòng phụ', () => {
    expect(describeFileWorkers({ state: 'DONE', labeledBy: an, group: [an, chi], viewerId: 'admin', isAdmin: true }))
      .toEqual({ tone: 'labeled', chip: 'Người làm', names: 'An' });
    expect(describeFileWorkers({ state: 'REVIEW', labeledBy: binh, frame: binh, group: [an], viewerId: 'admin', isAdmin: true }))
      .toEqual({ tone: 'labeled', chip: 'Người làm', names: 'Bình' });
  });

  it('ADMIN: người được giao khác người label thành dòng phụ (giao riêng ưu tiên hơn cả nhóm)', () => {
    expect(describeFileWorkers({ state: 'DRAFT', labeledBy: an, frame: binh, group: [chi], viewerId: 'admin', isAdmin: true }))
      .toEqual({ tone: 'labeled', chip: 'Người làm', names: 'An', note: 'Giao riêng: Bình' });
    expect(describeFileWorkers({ state: 'DONE', labeledBy: dung, group: [an, chi], viewerId: 'admin', isAdmin: true }))
      .toEqual({ tone: 'labeled', chip: 'Người làm', names: 'Dũng', note: 'Cả nhóm: An, Chi' });
  });

  it('người xem chính là người label: ghi "Bạn"; người khác thấy người label (không thấy người được giao cả nhóm)', () => {
    expect(describeFileWorkers({ state: 'REVIEW', labeledBy: an, group: [], viewerId: 'an', isAdmin: false }))
      .toEqual({ tone: 'labeled', chip: 'Người làm', names: 'Bạn' });
    expect(describeFileWorkers({ state: 'DONE', labeledBy: binh, group: [], viewerId: 'an', isAdmin: false }))
      .toEqual({ tone: 'labeled', chip: 'Người làm', names: 'Bình' });
    expect(describeFileWorkers({ state: 'DRAFT', labeledBy: binh, frame: an, group: [], viewerId: 'an', isAdmin: false }))
      .toEqual({ tone: 'labeled', chip: 'Người làm', names: 'Bình', note: 'Giao riêng cho bạn' });
  });

  it('ảnh đã làm nhưng không biết người label (dữ liệu cũ): hiện phân công, không bao giờ "Chưa có người làm"', () => {
    expect(describeFileWorkers({ state: 'DONE', group: [], viewerId: 'admin', isAdmin: true })).toBeNull();
    expect(describeFileWorkers({ state: 'DRAFT', group: [an], viewerId: 'admin', isAdmin: true }))
      .toEqual({ tone: 'group', chip: 'Cả nhóm', names: 'An' });
  });

  it('ảnh Chưa làm bỏ qua labeledBy (nếu có) và vẫn hiện người được giao', () => {
    expect(describeFileWorkers({ state: 'UNSTARTED', labeledBy: an, group: [], viewerId: 'admin', isAdmin: true }))
      .toEqual({ tone: 'none', chip: 'Chưa có người làm', names: '' });
  });
});

describe('describeGroupAssignment', () => {
  it('hai dòng: cả nhóm và giao riêng kèm số ảnh', () => {
    expect(describeGroupAssignment({ assignees: [an, chi], frameAssignees: [{ ...binh, files: 3 }, { ...dung, files: 1 }] }))
      .toEqual({ group: 'An, Chi', frame: 'Bình · 3 ảnh, Dũng · 1 ảnh', empty: false });
  });

  it('bỏ giao nhóm nhưng còn ảnh giao riêng: không được trống', () => {
    expect(describeGroupAssignment({ assignees: [], frameAssignees: [{ ...binh, files: 1 }] }))
      .toEqual({ group: 'chưa giao', frame: 'Bình · 1 ảnh', empty: false });
  });

  it('chỉ khi cả hai đều rỗng mới là chưa giao cho ai; thiếu frameAssignees (dữ liệu cũ) coi như rỗng', () => {
    expect(describeGroupAssignment({ assignees: [] })).toEqual({ group: 'chưa giao', frame: null, empty: true });
    expect(describeGroupAssignment({ assignees: [an] })).toEqual({ group: 'An', frame: null, empty: false });
  });
});
