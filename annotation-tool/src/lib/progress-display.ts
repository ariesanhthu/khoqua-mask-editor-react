import type { FileGroupSummary, PersonProgress } from '@/types';

/**
 * Logic hiển thị của dashboard Tiến độ (2026-12-03, chỉ ADMIN). Hàm thuần để test được không cần trình duyệt.
 */

export type Counts = { total: number; unstarted: number; draft: number; review: number; done: number };
export type Segment = { key: 'done' | 'review' | 'draft' | 'unstarted'; label: string; count: number; width: number };

const SEGMENTS: Array<{ key: Segment['key']; label: string }> = [
  { key: 'done', label: 'Hoàn thành' },
  { key: 'review', label: 'Cần review' },
  { key: 'draft', label: 'Bản nháp' },
  { key: 'unstarted', label: 'Chưa làm' },
];

/**
 * Các đoạn của một thanh tiến độ, độ rộng tính theo phần trăm của `scale`.
 * Theo người: `scale` = phần việc lớn nhất trong dự án, nên độ dài thanh thể hiện cả khối lượng.
 * Theo nhóm: `scale` = tổng ảnh của chính nhóm đó (thanh 100 %).
 */
export function barSegments(counts: Counts, scale = counts.total): Segment[] {
  if (scale <= 0) return SEGMENTS.map((item) => ({ ...item, count: counts[item.key], width: 0 }));
  return SEGMENTS.map((item) => ({ ...item, count: counts[item.key], width: (counts[item.key] / scale) * 100 }));
}

export function percentDone(counts: Pick<Counts, 'done' | 'total'>): number {
  return counts.total > 0 ? Math.round((counts.done / counts.total) * 100) : 0;
}

/** Câu đọc cho trình đọc màn hình và tooltip, liệt kê mọi trạng thái khác 0. */
export function countsSentence(counts: Counts): string {
  if (counts.total <= 0) return 'Chưa có ảnh';
  const parts = SEGMENTS.filter((item) => counts[item.key] > 0).map((item) => `${counts[item.key]} ${item.label.toLowerCase()}`);
  return `${counts.done}/${counts.total} ảnh hoàn thành. ${parts.join(', ')}.`;
}

export type PeopleSort = 'name' | 'remaining' | 'slowest';
export type GroupSort = 'name' | 'least-done';

const byName = (a: string, b: string) => a.localeCompare(b, 'vi', { numeric: true });
const ratio = (counts: Pick<Counts, 'done' | 'total'>) => (counts.total > 0 ? counts.done / counts.total : 1);

/**
 * Sắp người: theo tên; còn nhiều ảnh chưa hoàn thành nhất trước; hoặc tỉ lệ hoàn thành thấp nhất trước
 * (người chưa có ảnh nào xuống cuối). Hòa thì theo tên.
 */
export function sortPeople(people: PersonProgress[], mode: PeopleSort): PersonProgress[] {
  const list = [...people];
  if (mode === 'remaining') list.sort((a, b) => (b.total - b.done) - (a.total - a.done) || byName(a.displayName, b.displayName));
  else if (mode === 'slowest') list.sort((a, b) => ratio(a) - ratio(b) || byName(a.displayName, b.displayName));
  else list.sort((a, b) => byName(a.displayName, b.displayName));
  return list;
}

export function sortGroups(groups: FileGroupSummary[], mode: GroupSort): FileGroupSummary[] {
  const list = [...groups];
  if (mode === 'least-done') list.sort((a, b) => ratio(a) - ratio(b) || byName(a.name, b.name));
  else list.sort((a, b) => byName(a.name, b.name));
  return list;
}

/** Nguồn phân công của một người, viết theo cách admin nói: "2 nhóm, 3 ảnh giao riêng". */
export function assignmentSource(person: Pick<PersonProgress, 'groups' | 'frames'>): string {
  const parts: string[] = [];
  if (person.groups) parts.push(`${person.groups} nhóm`);
  if (person.frames) parts.push(`${person.frames} ảnh giao riêng`);
  return parts.join(', ');
}

/** Thời điểm lưu gần nhất dạng tương đối ("12 phút trước"); quá 7 ngày thì ghi ngày. */
export function relativeTime(iso: string | null, now: Date = new Date()): string {
  if (!iso) return '';
  const time = new Date(iso);
  if (Number.isNaN(time.getTime())) return '';
  const minutes = Math.floor((now.getTime() - time.getTime()) / 60_000);
  if (minutes < 1) return 'vừa xong';
  if (minutes < 60) return `${minutes} phút trước`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} giờ trước`;
  const days = Math.floor(hours / 24);
  if (days <= 7) return `${days} ngày trước`;
  return time.toLocaleDateString('vi-VN');
}
