import { describe, expect, it } from 'vitest';
import type { AnnotationPolygon } from '@/types';
import { isClosingHover, isOpenPolylineSelfCrossing, pointReachesBoundary, subtractStartPoint, subtractStartTarget } from './paint-subtract';

const rectangle = (id: string, left: number, top: number, right: number, bottom: number, locked = false): AnnotationPolygon => ({
  id,
  label: id,
  nodes: [[left, top], [right, top], [right, bottom], [left, bottom]].map(([x, y], index) => ({ id: `${id}-${index}`, x, y })),
  ...(locked ? { meta: { locked: true } } : {}),
});

// Paint (−) (người dùng xác nhận 2026-11-28): điểm đầu BẮT BUỘC trên biên mask, tự hít biên kể cả khi tắt nam châm (D5);
// đường mở = cắt, khép về điểm đầu = trừ (D4).
describe('subtractStartTarget — điểm đầu Paint (−) phải nằm trên biên (D5)', () => {
  it('nhấp sát biên thì hít lên biên (hàm không nhận cờ nam châm)', () => {
    const target = subtractStartTarget([rectangle('A', 0, 0, 100, 100)], { x: 50, y: 6 }, 14);
    expect(target?.polygonId).toBe('A');
    expect(target?.point).toEqual({ x: 50, y: 0 });
  });

  it('nhấp xa biên (giữa mask hoặc ngoài mask) thì không có điểm đầu', () => {
    expect(subtractStartTarget([rectangle('A', 0, 0, 100, 100)], { x: 50, y: 50 }, 14)).toBeNull();
    expect(subtractStartTarget([rectangle('A', 0, 0, 100, 100)], { x: 150, y: 50 }, 14)).toBeNull();
  });

  it('bỏ qua mask khóa: biên mask khóa không làm điểm đầu', () => {
    const polygons = [rectangle('L', 0, 0, 100, 100, true), rectangle('A', 120, 0, 200, 100)];
    expect(subtractStartTarget(polygons, { x: 50, y: 4 }, 14)).toBeNull();
    expect(subtractStartTarget(polygons, { x: 105, y: 50 }, 14)).toBeNull();
    expect(subtractStartTarget(polygons, { x: 116, y: 50 }, 14)?.polygonId).toBe('A');
  });
});

describe('trạng thái bản nháp cho hướng dẫn và cách vẽ', () => {
  it('pointReachesBoundary: sát biên hoặc ra ngoài mọi mask là đã tới biên; sâu trong mask thì chưa', () => {
    const polygons = [rectangle('A', 0, 0, 100, 100)];
    expect(pointReachesBoundary(polygons, { x: 100, y: 50 }, 5)).toBe(true);
    expect(pointReachesBoundary(polygons, { x: 97, y: 50 }, 5)).toBe(true);
    expect(pointReachesBoundary(polygons, { x: 130, y: 50 }, 5)).toBe(true);
    expect(pointReachesBoundary(polygons, { x: 60, y: 50 }, 5)).toBe(false);
  });

  it('isClosingHover: chỉ khi có ≥ 3 điểm và con trỏ trong tầm của điểm đầu', () => {
    const draft = [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 50 }];
    expect(isClosingHover(draft, { x: 3, y: 2 }, 10)).toBe(true);
    expect(isClosingHover(draft, { x: 30, y: 30 }, 10)).toBe(false);
    expect(isClosingHover(draft.slice(0, 2), { x: 1, y: 1 }, 10)).toBe(false);
    expect(isClosingHover(draft, null, 10)).toBe(false);
  });

  it('isOpenPolylineSelfCrossing: chỉ xét các đoạn không kề nhau', () => {
    expect(isOpenPolylineSelfCrossing([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }])).toBe(false);
    expect(isOpenPolylineSelfCrossing([{ x: 20, y: 0 }, { x: 20, y: 80 }, { x: 80, y: 80 }, { x: 80, y: 30 }, { x: 10, y: 30 }])).toBe(true);
  });
});

// Người dùng xác nhận 2026-12-01: giữ đường chờ và cho nối tiếp — điểm đầu được nằm trên biên HOẶC trên một đường chờ
// (đầu mút hoặc thân, trong tầm hít), hít lên đó kể cả khi tắt nam châm.
describe('subtractStartPoint — điểm đầu trên biên hoặc trên đường chờ', () => {
  const A = rectangle('A', 0, 0, 100, 100);
  const pending = new Map([['A', [{ a: { x: 50, y: 0 }, b: { x: 50, y: 60 } }]]]);

  it('nhấp sát thân đường chờ giữa mask: điểm đầu nằm trên đường chờ, không có anchor biên', () => {
    const start = subtractStartPoint([A], pending, { x: 55, y: 40 }, 14);
    expect(start?.anchor).toBeNull();
    expect(start?.point).toEqual({ x: 50, y: 40 });
  });

  it('nhấp sát đầu mút đường chờ thì hít đúng đầu mút', () => {
    expect(subtractStartPoint([A], pending, { x: 52, y: 66 }, 14)?.point).toEqual({ x: 50, y: 60 });
  });

  it('gần biên hơn đường chờ thì lấy biên (có anchor)', () => {
    const start = subtractStartPoint([A], pending, { x: 3, y: 40 }, 14);
    expect(start?.anchor?.polygonId).toBe('A');
    expect(start?.point).toEqual({ x: 0, y: 40 });
  });

  it('xa cả biên lẫn đường chờ thì từ chối; không có đường chờ thì như subtractStartTarget', () => {
    expect(subtractStartPoint([A], pending, { x: 80, y: 50 }, 14)).toBeNull();
    expect(subtractStartPoint([A], new Map(), { x: 55, y: 40 }, 14)).toBeNull();
    expect(subtractStartPoint([A], undefined, { x: 50, y: 6 }, 14)?.point).toEqual({ x: 50, y: 0 });
  });
});
