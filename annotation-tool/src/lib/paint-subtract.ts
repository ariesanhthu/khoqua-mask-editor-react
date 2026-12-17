import type { AnnotationPolygon } from '@/types';
import { cachedPolygonBounds, pointInMask, polygonRings, projectOntoSegment, segmentsIntersect } from './geometry-primitives';
import { findAnchorTarget, type AnchorTarget } from './mask-anchor';

/**
 * PAINT (−): CẮT HAY TRỪ (người dùng xác nhận 2026-11-28, docs/PLAN_20261128_ASSIGN_REVIEW_PAINT_CUT.md §4.3).
 *
 * - Đường MỞ (không bao diện tích), bao nhiêu điểm cũng được = CẮT; hình KHÉP về điểm đầu (có diện tích) = TRỪ (D4).
 *   "Khép" = nhấp đúp lên điểm đầu khi có ≥ 3 điểm hoặc nút Khép kín & trừ (quyết định của agent AD1).
 * - Điểm đầu BẮT BUỘC nằm trên biên một mask không khóa; nhấp gần biên thì hít lên biên kể cả khi nút nam châm tắt (D5).
 *   Từ 2026-12-01 (người dùng xác nhận) điểm đầu cũng được nằm trên một đường chờ để nối tiếp (`subtractStartPoint`).
 *
 * Hàm thuần dùng chung cho canvas (nhấp, vẽ bản nháp) và ô hướng dẫn ở sidebar; không phụ thuộc trạng thái nam châm.
 */

type Point = { x: number; y: number };

/** Điểm đầu của bản nháp Paint (−): điểm neo trên biên (vòng ngoài hoặc lỗ) của mask KHÔNG khóa trong `tolerance`, hoặc null. */
export function subtractStartTarget(polygons: readonly AnnotationPolygon[], point: Point, tolerance: number): AnchorTarget | null {
  const locked = new Set(polygons.filter((polygon) => polygon.meta?.locked).map((polygon) => polygon.id));
  return findAnchorTarget(polygons, point, tolerance, locked.size ? { excludeIds: locked } : {});
}

/** Đường chờ của phiên theo id mask (cùng dạng `PendingCuts` của mask-cut; khai báo cấu trúc để tránh import vòng). */
type PendingLines = ReadonlyMap<string, ReadonlyArray<{ a: Point; b: Point }>>;

/**
 * Điểm đầu Paint (−) khi có đường chờ (người dùng xác nhận 2026-12-01: giữ đường chờ, cho nối tiếp): điểm đầu được nằm
 * trên biên mask không khóa HOẶC trên một đường chờ (đầu mút hoặc thân) trong `tolerance`; lấy chỗ gần nhất. Không phụ
 * thuộc nam châm. `anchor` chỉ có khi điểm nằm trên biên (canvas chèn đỉnh vào mask như neo thường); trên đường chờ thì
 * `anchor` null và điểm đứng nguyên chỗ đó, để mask-cut ghép đường mới với đường chờ trên cùng đồ thị.
 */
export function subtractStartPoint(
  polygons: readonly AnnotationPolygon[],
  pending: PendingLines | undefined,
  point: Point,
  tolerance: number,
): { point: Point; anchor: AnchorTarget | null } | null {
  const anchor = subtractStartTarget(polygons, point, tolerance);
  let best: { point: Point; anchor: AnchorTarget | null; distance: number } | null = anchor
    ? { point: anchor.point, anchor, distance: Math.hypot(anchor.point.x - point.x, anchor.point.y - point.y) }
    : null;
  for (const segments of pending?.values() ?? []) {
    for (const segment of segments) {
      const hit = projectOntoSegment(point, segment.a, segment.b);
      if (hit.distance <= tolerance && (!best || hit.distance < best.distance)) {
        best = { point: { x: hit.x, y: hit.y }, anchor: null, distance: hit.distance };
      }
    }
  }
  return best ? { point: best.point, anchor: best.anchor } : null;
}

/**
 * Điểm cuối "đã tới biên" (để tách): nằm trong `tolerance` quanh biên một mask không khóa, hoặc ở ngoài mọi mask không
 * khóa (đường đã đi qua biên). Sâu trong mask thì chưa: đường sẽ thành đường chờ.
 */
export function pointReachesBoundary(polygons: readonly AnnotationPolygon[], point: Point, tolerance: number): boolean {
  let inside = false;
  for (const polygon of polygons) {
    if (polygon.meta?.locked || polygon.nodes.length < 3) continue;
    const bounds = cachedPolygonBounds(polygon);
    if (point.x < bounds.left - tolerance || point.x > bounds.right + tolerance || point.y < bounds.top - tolerance || point.y > bounds.bottom + tolerance) continue;
    for (const ring of polygonRings(polygon)) {
      for (let index = 0; index < ring.length; index += 1) {
        if (projectOntoSegment(point, ring[index], ring[(index + 1) % ring.length]).distance <= tolerance) return true;
      }
    }
    if (!inside && pointInMask(point, polygon)) inside = true;
  }
  return !inside;
}

/** Con trỏ đang ở điểm đầu của bản nháp ≥ 3 điểm: nhấp đúp ở đây sẽ KHÉP và trừ (xem trước tô đỏ). */
export function isClosingHover(draft: readonly Point[], hover: Point | null | undefined, tolerance: number): boolean {
  return Boolean(hover && draft.length >= 3 && Math.hypot(hover.x - draft[0].x, hover.y - draft[0].y) <= tolerance);
}

/** Đường mở tự giao nhau (hai đoạn KHÔNG kề nhau cắt nhau) tạo vòng có diện tích, nên không phải đường cắt (AD3). */
export function isOpenPolylineSelfCrossing(points: readonly Point[]): boolean {
  for (let i = 0; i + 1 < points.length; i += 1) {
    for (let j = i + 2; j + 1 < points.length; j += 1) {
      if (segmentsIntersect([points[i].x, points[i].y], [points[i + 1].x, points[i + 1].y], [points[j].x, points[j].y], [points[j + 1].x, points[j + 1].y])) return true;
    }
  }
  return false;
}
