'use client';

import type { PaintDraftInfo } from './editor-canvas';

/**
 * Hướng dẫn Paint (−) ở ĐẦU sidebar phải, màu nổi bật khác phần còn lại (người dùng xác nhận 2026-11-28, D7).
 * Nền tint + viền 1 px hổ phách đủ 4 cạnh (quyết định của agent AD9, chỉnh 2026-11-30: không dùng viền trái dày).
 * Danh sách kiểm sống theo bản nháp: điểm đầu trên biên hoặc trên đường chờ (bắt buộc, D5 + 2026-12-01), điểm cuối tới
 * biên để tách (D6).
 */
export default function PaintSubtractHint({ info, onCut, onClose }: { info: PaintDraftInfo | null; onCut(): void; onClose(): void }) {
  const points = info?.points ?? 0;
  const start = info?.startRejected ? 'bad' : points > 0 ? 'ok' : 'todo';
  const end = points >= 2 && info?.endOnBoundary ? 'ok' : 'todo';
  return (
    <section className="paint-subtract-hint" aria-label="Hướng dẫn Paint trừ">
      <h3>Paint (−): cắt hoặc trừ</h3>
      <ul>
        <li className={start}><span aria-hidden="true">{start === 'ok' ? '✓' : start === 'bad' ? '✗' : '○'}</span>
          {start === 'bad' ? 'Nhấp sát biên của một mask không khóa hoặc sát nét đỏ chờ để đặt điểm đầu.' : 'Điểm đầu trên biên hoặc trên đường chờ'}</li>
        <li className={end}><span aria-hidden="true">{end === 'ok' ? '✓' : '○'}</span>Điểm cuối trên biên để tách</li>
      </ul>
      <p>{info?.closingHover ? 'Nhấp đúp điểm đầu để khép kín và trừ.' : 'Đường mở = cắt. Khép về điểm đầu = trừ.'}</p>
      <div className="paint-subtract-actions">
        <button type="button" className="button primary" disabled={points < 2} onClick={onCut}>Cắt theo đường</button>
        <button type="button" className="button ghost" disabled={points < 3} onClick={onClose}>Khép kín &amp; trừ</button>
      </div>
    </section>
  );
}
