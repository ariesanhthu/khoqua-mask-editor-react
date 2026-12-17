import { describe, expect, it } from 'vitest';
import type { FileGroupSummary, PersonProgress } from '@/types';
import { assignmentSource, barSegments, countsSentence, percentDone, relativeTime, sortGroups, sortPeople } from './progress-display';

const person = (displayName: string, total: number, done: number, extra: Partial<PersonProgress> = {}): PersonProgress => ({
  userId: displayName, displayName, role: 'ANNOTATOR', groups: 0, frames: 0, total, unstarted: total - done, draft: 0, review: 0,
  done, shared: 0, labeled: 0, lastSavedAt: null, locked: 0, ...extra,
});
const group = (name: string, total: number, done: number): FileGroupSummary => ({
  id: name, name, total, unstarted: total - done, draft: 0, review: 0, done, locked: 0, assignees: [],
});

describe('barSegments', () => {
  it('theo người: độ rộng tính trên phần việc lớn nhất, thanh ngắn hơn khi ít ảnh hơn', () => {
    const widths = barSegments({ total: 30, done: 15, review: 6, draft: 3, unstarted: 6 }, 60).map((s) => [s.key, s.width]);
    expect(widths).toEqual([['done', 25], ['review', 10], ['draft', 5], ['unstarted', 10]]);
  });

  it('theo nhóm: mặc định là 100 % của chính nhóm; nhóm rỗng không chia cho 0', () => {
    expect(barSegments({ total: 4, done: 1, review: 1, draft: 1, unstarted: 1 }).map((s) => s.width)).toEqual([25, 25, 25, 25]);
    expect(barSegments({ total: 0, done: 0, review: 0, draft: 0, unstarted: 0 }).every((s) => s.width === 0)).toBe(true);
  });
});

describe('percentDone và countsSentence', () => {
  it('làm tròn phần trăm và đọc mọi trạng thái khác 0', () => {
    expect(percentDone({ done: 1, total: 3 })).toBe(33);
    expect(percentDone({ done: 0, total: 0 })).toBe(0);
    expect(countsSentence({ total: 10, done: 4, review: 3, draft: 0, unstarted: 3 })).toBe('4/10 ảnh hoàn thành. 4 hoàn thành, 3 cần review, 3 chưa làm.');
    expect(countsSentence({ total: 0, done: 0, review: 0, draft: 0, unstarted: 0 })).toBe('Chưa có ảnh');
  });
});

describe('sortPeople', () => {
  const people = [person('Lan', 10, 9), person('An', 40, 10), person('Minh', 0, 0), person('Bình', 20, 2)];

  it('theo tên dùng thứ tự tiếng Việt', () => {
    expect(sortPeople(people, 'name').map((p) => p.displayName)).toEqual(['An', 'Bình', 'Lan', 'Minh']);
  });

  it('còn nhiều việc nhất trước', () => {
    expect(sortPeople(people, 'remaining').map((p) => p.displayName)).toEqual(['An', 'Bình', 'Lan', 'Minh']);
  });

  it('chậm nhất trước; người chưa có ảnh xuống cuối', () => {
    expect(sortPeople(people, 'slowest').map((p) => p.displayName)).toEqual(['Bình', 'An', 'Lan', 'Minh']);
  });
});

describe('sortGroups', () => {
  it('theo tên số tự nhiên, hoặc nhóm ít hoàn thành nhất trước', () => {
    const groups = [group('nhom-10', 10, 5), group('nhom-2', 10, 9), group('nhom-1', 4, 0)];
    expect(sortGroups(groups, 'name').map((g) => g.name)).toEqual(['nhom-1', 'nhom-2', 'nhom-10']);
    expect(sortGroups(groups, 'least-done').map((g) => g.name)).toEqual(['nhom-1', 'nhom-10', 'nhom-2']);
  });
});

describe('assignmentSource và relativeTime', () => {
  it('ghi nguồn phân công bằng lời', () => {
    expect(assignmentSource({ groups: 2, frames: 3 })).toBe('2 nhóm, 3 ảnh giao riêng');
    expect(assignmentSource({ groups: 0, frames: 1 })).toBe('1 ảnh giao riêng');
    expect(assignmentSource({ groups: 0, frames: 0 })).toBe('');
  });

  it('thời gian tương đối, quá 7 ngày ghi ngày', () => {
    const now = new Date('2026-12-03T10:00:00Z');
    expect(relativeTime(null, now)).toBe('');
    expect(relativeTime('2026-12-03T09:59:40Z', now)).toBe('vừa xong');
    expect(relativeTime('2026-12-03T09:48:00Z', now)).toBe('12 phút trước');
    expect(relativeTime('2026-12-03T07:00:00Z', now)).toBe('3 giờ trước');
    expect(relativeTime('2026-12-01T10:00:00Z', now)).toBe('2 ngày trước');
    expect(relativeTime('2026-11-01T10:00:00Z', now)).toMatch(/2026/);
  });
});
