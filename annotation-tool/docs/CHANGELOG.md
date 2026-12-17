# Nhật ký thay đổi và quyết định

Mục mới thêm **lên đầu**. Ghi ngày tuyệt đối. Mỗi mục phân biệt rõ:

- **Người dùng xác nhận:** yêu cầu/quyết định do người dùng nêu hoặc duyệt.
- **Đã kiểm chứng:** lệnh/test thật đã chạy, kèm kết quả.
- **Chưa kiểm chứng:** việc chưa làm hoặc không làm được (ví dụ UI chuột, production, Drive).

Mẫu một mục:

```markdown
## YYYY-MM-DD — Tiêu đề ngắn

- **Thay đổi:** …
- **Kiến trúc/ảnh hưởng:** module, API, schema, dữ liệu cũ bị tác động (hoặc “không”).
- **Người dùng xác nhận:** …
- **Đã kiểm chứng:** `npm run typecheck` / `npm test` (N test) / `npm run lint` / `npm run build` …
- **Chưa kiểm chứng:** …
- **Tài liệu đã cập nhật:** …
```

---

## 2026-12-17 — Hướng dẫn agent và `GET /api/agent`

- **Thay đổi:** `lib/agent-guide.ts` (nguồn duy nhất: hướng dẫn markdown, quy trình, công cụ MCP, endpoint) và route
  mới `GET /api/agent` (JSON, `?format=markdown` trả văn bản). Gói MCP: `AGENT_GUIDE.md` sinh bằng `npm run guide:sync`,
  server instructions trỏ tới hướng dẫn. `.gitignore` gốc bỏ qua `.omc/`, `*.stackdump`, `*.pid`, `*.build.log`.
- **Kiến trúc/ảnh hưởng:** route chỉ đọc, cần đăng nhập (proxy không đổi), không truy cập DB. Không đổi route/type/schema
  cũ. Bảng API trong ARCHITECTURE và bản đồ ảnh hưởng AGENT_GUIDE §6 đã thêm dòng.
- **Người dùng yêu cầu/xác nhận:** "tạo docs cho agent mcp, tạo thêm api page để agent get"; chọn dạng endpoint tài
  liệu `GET /api/agent` cần đăng nhập.
- **Đã kiểm chứng:** `npm run typecheck` sạch; `npm test` 481/481 (47 file, gồm 4 test mới `agent-guide.test.ts`: mọi
  endpoint liệt kê có route thật và export đúng method, chỉ `mask_apply_plan` ghi, route trả JSON/markdown);
  `npm run lint` sạch; `npm run build` ok (`/api/agent` động). Gói MCP 69/69 (thêm test khớp danh sách công cụ và bản
  chép), typecheck sạch. End-to-end cô lập 17/17 (`--no-browser`), rồi gọi thật qua proxy: không cookie → 401, đăng
  nhập → JSON đủ 10 công cụ/10 endpoint + tài khoản, markdown `text/markdown`, `no-store`.
  Lần chạy gate đầu: typecheck lỗi do `.next/types` cũ trỏ tới `admin/progress` đã xóa (hết sau build) và test thời gian
  `geometry-primitives.test.ts` (30.5 ms > 30 ms khi máy thiếu RAM; chạy lại pass) — không liên quan thay đổi này.
- **Chưa kiểm chứng:** production.
- **Tài liệu đã cập nhật:** MASK_EDITOR_MCP.md, ARCHITECTURE (bảng API), AGENT_GUIDE §6, `mcp/mask-editor/README.md`.

## 2026-12-17 — Mask Editor MCP: agent xem mask, tìm lỗi, tạo/sửa/xóa polygon

- **Thay đổi:** gói mới `mcp/mask-editor/` (MCP stdio, 10 công cụ `mask_*`), đăng ký `mask-editor` trong `.mcp.json`
  (không chứa secret). Xem mask có lớp polygon, tìm polygon nghi lỗi, lập kế hoạch sửa (`create`, `replace`,
  `add_region`, `subtract_region`, `merge`, `relabel`, `remove_hole`, `delete`), áp dụng, hoàn tác qua nhật ký ghi.
- **Kiến trúc/ảnh hưởng:** không đổi code, route, schema, type, dependency hay cấu hình nào của `annotation-tool/`.
  MCP là client HTTP đăng nhập như người dùng (cookie `auth-token`), đi qua khóa + `baseRevision` + version sẵn có.
  Import chỉ đọc `geometry-primitives.ts`, `polygon-labels.ts`, `label-colors.ts`; ai sửa các file này nên chạy lại
  `npm test` của gói MCP. Dependency riêng của gói: `@modelcontextprotocol/sdk`, `zod`, `sharp`. Không thuộc 4 cổng
  và không vào bản build Vercel (ngoài Root Directory).
- **Người dùng xác nhận:** chỉ xem + sửa, không có công cụ Đạt / Cần sửa; sửa ảnh REVIEW/DONE được phép, kế hoạch
  cảnh báo `→ DRAFT` trước khi ghi.
- **Agent quyết định:** không bao giờ chiếm khóa, kể cả khóa của cùng tài khoản ở phiên khác (`lockedBySelf`); ghi lên
  URL không phải localhost cần `MASK_EDITOR_ALLOW_REMOTE_WRITES=1`; polygon sửa mang `meta.source = 'human'` như
  editor; các lựa chọn khác ở [MASK_EDITOR_MCP.md](MASK_EDITOR_MCP.md) §3.
- **Đã kiểm chứng:** `npm test` trong gói 67/67 pass, `npm run typecheck` sạch. End-to-end
  `node mcp/mask-editor/e2e/run-e2e.mjs` trên bản sao cô lập (PGlite, `/api/health` không có DB/Blob/Drive) 18/18 pass:
  áp dụng đúng trạng thái kế hoạch và giữ nguyên point u vấu, từ chối khi người khác / chính tài khoản đang giữ khóa
  (không gửi yêu cầu khóa), kế hoạch cũ bị từ chối, hoàn tác khôi phục chính xác, REVIEW → DRAFT, chặn ghi từ xa,
  không lộ mật khẩu/cookie/token. Ảnh chụp editor thật vẽ đúng polygon MCP đã ghi. Lần chạy đầu bị dev server hết bộ
  nhớ khi máy thiếu RAM (không liên quan MCP); chạy lại pass. Đã chạy thử trên 11 prelabel thật `drive/prelabel-production`
  (chỉ đọc, 1.242 polygon, 3.726 thao tác): không lỗi, kế hoạch ≤ 144 ms.
- **Chưa kiểm chứng:** production (Neon, Vercel Blob, R2); nhả khóa sau khi `PATCH` thất bại trên app thật (chỉ kiểm
  trên server giả); tình huống tranh chấp `takenOver`; Claude Code thật nạp `.mcp.json` (đã chạy đúng lệnh đó qua SDK).
  Chưa có tài khoản `agent-mcp` trên production: tạo tài khoản là thao tác ghi production, cần người dùng làm hoặc duyệt.
- **Tài liệu đã cập nhật:** [MASK_EDITOR_MCP.md](MASK_EDITOR_MCP.md) (mới), AGENT_GUIDE §7b, `docs/README.md`,
  `CLAUDE.md` gốc, `mcp/mask-editor/README.md`, `mcp/mask-editor/e2e/README.md`.

## 2026-12-03 — Tab Tiến độ cho ADMIN: theo người và theo nhóm

- **Người dùng yêu cầu:** dashboard admin xem tiến độ theo người (chỉ người được giao, không hiện người không được giao) và theo nhóm (số ảnh mỗi nhóm đã hoàn thành).
- **Đã làm:**
  - API mới `GET /api/projects/:id/progress` (chỉ ADMIN), `progress-service.ts`, type `PersonProgress`/`ProjectPeopleProgress`, `getPeopleProgress` trong api-client.
  - Component `progress-board.tsx`, tab "Tiến độ" trong `dashboard.tsx`, CSS cuối `globals.css`.
  - Tiến độ theo nhóm dùng lại `GET /groups`, không đổi API cũ.
- **Định nghĩa phần việc** (agent chọn, theo luật "Làm ảnh tiếp theo" hiện có): ảnh giao riêng + ảnh của nhóm được giao, trừ ảnh giao riêng cho người khác. Chi tiết ở `REVIEW_AND_ASSIGNMENT.md` §3.5.
- **Chưa được người dùng xác nhận:** thang chung cho thanh theo người; ảnh của nhóm giao nhiều người được tính cho mỗi người.
- **Đã kiểm chứng:** `progress-service.test.ts`, `progress-display.test.ts`; ảnh chụp 1440×900 và 390×844 trên bản sao cô lập dữ liệu giả; 4 cổng (xem kết quả cuối phiên).
- **Chưa kiểm chứng:** dữ liệu thật/production, Safari/Firefox.

## 2026-12-02 — Chốt câu hỏi mở của kế hoạch một Người làm / ghi nhận duyệt (chưa cài đặt)

- **Người dùng xác nhận:**
  - Q1 (a): REVIEWER thấy mọi ảnh thuộc nhóm.
  - Q2 (a) và Q3 (a): migration giữ người làm thật, phần còn lại chia khối liền nhau.
  - Q4 (a): `group_assignments` giữ và đóng băng.
  - Q8 (c): không lưu lý do "Cần sửa".
  - Q10 (a): Đạt Bản nháp từ `/review` theo C2.
  - Q13 (a): REVIEWER chọn được làm Người làm, nằm ở nhóm riêng trong danh sách chọn.
  - Q5–Q7, Q9, Q11, Q12, Q14, Q15 theo khuyến nghị.
  - Ảnh có người sửa cuối là ADMIN hiện đúng "Người làm · Admin".
  - Chi tiết: `PLAN_20261201_SINGLE_WORKER_REVIEW.md` §10.
- **Đã kiểm chứng:** working tree sau Agent H + R: typecheck sạch, lint sạch, 464/464 test (44 file), build thành công.
- **Chưa kiểm chứng:** chưa cài đặt phase nào của kế hoạch; chưa chạy dry run trên production (cần người dùng cho phép riêng).

## 2026-12-01 — Home: người label trên thẻ ảnh, từ ngữ Hoàn thành, tiến độ hai đoạn, sửa bố cục (Agent H)

- **Thay đổi:**
  - Thẻ ảnh đã làm (Bản nháp/Cần review/Hoàn thành) hiện **Người làm** = người lưu hoặc nộp mask gần nhất; ảnh Chưa làm hiện người được giao. "Chưa có người làm" chỉ khi ảnh Chưa làm và không ai được giao (trước đây hiện cả trên ảnh DONE).
  - "Hoàn thành" chỉ cho `DONE`: "2/23 ảnh hoàn tất" → "2/23 ảnh hoàn thành", dòng đầu trang nhóm, "Nhóm đã hoàn thành". Thẻ ảnh REVIEW: "Đã hoàn tất gán nhãn, chờ duyệt" → "Đã nộp, chờ duyệt". Nút "Tải ảnh hoàn tất" và API giữ tên.
  - Tiến độ dự án/nhóm hai đoạn (Hoàn thành xanh lá + Cần review tím) có chú thích.
  - Thẻ ảnh: hàng hai nút Review + thao tác chính; "Chỉnh sửa lại" ở ảnh Cần review/Hoàn thành không còn là nút tô và có câu cảnh báo hiện sẵn; "Xem / xóa version" và "Bỏ giao riêng" (ADMIN) gom vào hàng phụ.
  - Thanh Giao riêng ảnh chỉ hiện khi đã chọn ảnh, dính đáy màn hình; trước đó có dòng gợi ý + Chọn cả trang.
  - Sửa: hộp thoại phân công/version bị ghim góc trên trái (preflight xóa `margin:auto`); tên nhóm bị cắt; nút "Phân công nhóm" gãy 3 dòng; ô số liệu thứ 4 lẻ hàng; bỏ chữ nhỏ lặp tiêu đề (giữ tên thương hiệu); nhãn trạng thái 9 → 11 px (chỉ Home); nút chính ở Home dùng `Primary / 600` (5,2:1) thay `Primary / 500` (4,4:1); gợi ý ô tìm `Gray / 500`; chữ phụ panel dữ liệu 11 → 12 px.
  - 390 px: tab tổng quan không bị cắt, tab lọc trong nhóm xuống dòng, trang hết tràn ngang (scrollWidth 453 → 390).
  - Nhỏ: gợi ý ô tìm theo tab, tab "Theo nhóm" có số nhóm, câu trống cho người chưa được giao gì nói cả "nhóm ảnh hoặc từng ảnh", tiêu đề người không phải ADMIN là "Việc của tôi".
- **Kiến trúc/ảnh hưởng:** `GET /api/projects/:id/files` thêm `LEFT JOIN annotations` + `users` và trường tùy chọn `FileListItem.labeledBy` (tương thích ngược; editor sidebar dùng cùng API, bỏ qua trường). `assignment-display.describeFileWorkers` nhận thêm `state`, `labeledBy`. `home-filters.ts` thêm `searchPlaceholder`, `progressSegments`. CSS Home mới nằm trong một khối riêng sau `.assign-dialog`, phần lớn giới hạn trong `.dashboard-shell`; `.progress-track` thêm `display:flex` (thanh của dataset-import vẫn một đoạn). Không đổi quyền/SQL phân quyền, schema, mô hình phân công, save, khóa, export, Drive; không đụng editor-canvas/editor-workspace/review-workspace.
- **Người dùng xác nhận (2026-12-01):** (a) người label trên thẻ: ảnh đã làm hiện người lưu/nộp mask gần nhất, ảnh Chưa làm hiện người được giao, "Chưa có người làm" chỉ khi Chưa làm và không ai được giao. Quyền review **giữ quyền như hiện tại**. Mô hình phân công giữ nguyên (sẽ có kế hoạch riêng "một Người làm mỗi ảnh").
- **Chưa quyết (đã báo):** import và "đặt làm bản chính" ghi `last_edited_by` = ADMIN nên ảnh prelabel/kích hoạt version sẽ hiện ADMIN là Người làm. Dữ liệu tổng hợp không có trường hợp này (6/6 ảnh đã làm hiện đúng người gán nhãn, 0 ảnh hiện ADMIN).
- **Test mới:** `file-list-labeled-by.test.ts` (4, route thật trên PGlite: có/không annotation, Đạt và Cần sửa giữ người label, tài khoản đã xóa bỏ trường, người không phải ADMIN cũng nhận); `assignment-display.test.ts` +8 (ảnh đã làm; test cũ thêm `state: 'UNSTARTED'`, kỳ vọng không đổi); `home-filters.test.ts` +4.
- **Đã kiểm chứng:** `npm run typecheck` sạch, `npm test` **464 test / 44 file** qua (gồm test của Agent R làm song song), `npm run lint` sạch, `npm run build` qua. Chrome headless trên bản copy cô lập (PGlite + filesystem tổng hợp, `/api/health` database/blob = false), 1440×900 và 390×844: hộp thoại ở giữa, 0 tên nhóm bị cắt, nút nhóm cao 94 → 46 px, nhãn 11 px, không tràn ngang. `impeccable detect --cdp` (Home tổng quan, tab Cần review, trong nhóm): 1440 px 10/13/16 → 4/4/4, 390 px 9/11/15 → 3/3/3; còn lại: chữ thương hiệu trên h1 (giữ có chủ đích), logo/avatar gradient 4,0:1, tab đang chọn 4,4:1.
- **Chưa kiểm chứng:** tài khoản ANNOTATOR/REVIEWER trong trình duyệt (chỉ chụp bằng ADMIN; vai trò khác có test route); dữ liệu/production thật; Safari/Firefox; thao tác giao riêng thật trong trình duyệt sau khi đổi thanh (chỉ chọn ảnh, không bấm Giao). `canvas-browser-check` không chạy vì không đổi canvas.
- **Tài liệu đã cập nhật:** `REVIEW_AND_ASSIGNMENT.md` §3.4, `GROUPS_AND_IMPORT.md` §4, `ARCHITECTURE.md` (bảng API), `AGENT_GUIDE.md` (bản đồ ảnh hưởng), `CHANGELOG.md`.

---

## 2026-12-01 — `/review` là chỗ duyệt chính: Đạt & Tiếp theo, phím tắt, panel trên điện thoại

- **Người dùng xác nhận (2026-12-01):** "/review là chỗ duyệt chính"; tab Review của editor theo cùng luật. Quyền duyệt giữ nguyên (ai xem được ảnh thì duyệt được). Đạt Bản nháp từ `/review`, ghi người duyệt/thời điểm/lý do, nhãn "Bị trả về", một Người làm mỗi ảnh để cho kế hoạch riêng: **không làm ở đây**.
- **Thay đổi (`/review`):**
  - Nút chính **Đạt & Tiếp theo →** (cùng API Đạt, rồi sang ảnh `REVIEW` kế tiếp); **Đạt** thành nút phụ cạnh **Cần sửa · trả về Bản nháp** (cùng nhãn với tab Review của editor).
  - Ảnh kế tiếp dùng cùng phạm vi với tab Cần review ở Home (`grouped=1`): trước đây ADMIN bị đưa sang ảnh chưa phân nhóm không có trên Home (tái hiện trên bản copy trước khi sửa).
  - Phím tắt A (Đạt & Tiếp theo), R (Cần sửa, không hộp xác nhận, như nút cũ), N (ảnh kế tiếp), O (bật/tắt lớp phủ), hiện trên nút; bỏ qua khi đang gõ trong ô nhập/thanh trượt, khi kèm Ctrl/Cmd/Alt hoặc phím lặp.
  - Khối Kết luận lên đầu panel (thấy ngay ở 1440×900). Sau khi kết luận hoặc với ảnh Hoàn thành/chưa gửi duyệt, chỉ còn **Ảnh cần duyệt tiếp theo →** làm nút chính; câu chỉ xem cũ giữ nguyên.
  - **Mở trong editor** lên thanh trạng thái và mở `/editor/:id?tab=review`.
  - ≤ 760 px: panel duyệt không còn bị ẩn (trước đây không duyệt được trên điện thoại); xếp dưới canvas, nút 44 px. Chỉ `.review-shell`; editor trên màn hẹp không đổi.
- **Thay đổi (editor, tối thiểu):** `findNextReviewFile` của tab Review dùng chung hàm với `/review` nên cũng có `grouped=1`. Luật Đạt của editor không đổi.
- **Kiến trúc/ảnh hưởng:** mới `src/lib/review-flow.ts` (hàm thuần: `nextReviewQuery`, `pickNextReviewFile`, `reviewShortcutAction`, `isTypingTarget`, bảng `REVIEW_SHORTCUTS`). Sửa `review-workspace.tsx`, 2 chỗ trong `editor-workspace.tsx` (import + `findNextReviewFile`), khối review của `globals.css`. Không đổi schema, API, khóa, lưu, export, dữ liệu.
- **Đã kiểm chứng:**
  - `review-flow.test.ts` 10 test mới.
  - `npm run typecheck` sạch, `npm test` **464 test / 44 file** qua (gồm test của Agent H làm song song), `npm run lint` sạch, `npm run build` qua.
  - E2E Chrome headless trên bản copy cô lập ngoài repo (PGlite + filesystem, `/api/health` `database:false`, `blob:false`, dữ liệu tổng hợp có 1 ảnh `REVIEW` chưa phân nhóm): **25/25**. Một kiểm (toast của editor tự ẩn) chạy lại riêng có polling mới qua. Lần chạy đầu đỏ vì dev server biên dịch lạnh làm HMR tải lại route hiện tại, nuốt `router.push`; thêm bước làm nóng thì qua; production không có HMR.
  - Ảnh chụp trước/sau 1440×900 và 390×844.
  - `impeccable detect --cdp` trên `/review`: từ 5 xuống 2 phát hiện mỗi trang. Còn lại là màu `--editor-primary` 4.4:1 (advisory, token dùng chung với editor) và quy tắc `.queue-dot` gốc có glow (đã bị `.editor-shell .queue-dot` tắt khi hiển thị); cả hai có từ trước.
- **Chưa kiểm chứng:** thiết bị thật, Safari/Firefox; dữ liệu/production thật; tài khoản ANNOTATOR/REVIEWER trong trình duyệt (E2E dùng ADMIN).
- **Tài liệu đã cập nhật:** `REVIEW_AND_ASSIGNMENT.md` (R6, §4, §4b), `EDITOR_PIPELINE.md` (tab Review), `AGENT_GUIDE.md` (bản đồ ảnh hưởng), `CHANGELOG.md`.

---

## 2026-12-01 — Paint (−): một đường tách mọi mask nó đi xuyên; nối tiếp từ đường chờ

- **Thay đổi:**
  - Đường cắt mở tách **mọi** mask không khóa mà nó nối được hai biên, không chỉ một mask đích. Có mask đang chọn thì chỉ xét các mask đang chọn. Mỗi mask đánh giá độc lập cùng đường chờ của nó; label mới không trùng giữa các mask (một bộ cấp label cho cả thao tác). Bỏ ưu tiên `startPolygonId` (Agent B, 2026-11-30).
  - Điểm đầu Paint (−) được nằm trên biên mask **hoặc trên một đường chờ** (đầu mút/thân, tầm hít 14 px, kể cả khi tắt nam châm). Vòng chỉ báo xanh hiện cả khi trỏ sát đường chờ (không kèm nhãn "Tạo anchor"). Câu hướng dẫn ở sidebar đổi theo.
  - Guard 500 ms giữ nguyên.
- **Kiến trúc/ảnh hưởng:** `mask-cut.ts` tách lõi một mask thành `cutOneMask`, `applyPolylineCut` lặp qua các mask; bỏ `LineCutOptions.startPolygonId`, `PaintOptions.startPolygonId`. `paint-subtract.ts` thêm `subtractStartPoint`. `editor-canvas.tsx` (nhấp điểm đầu + vòng chỉ báo khi rê), `paint-subtract-hint.tsx`, câu gợi ý trong `editor-workspace.tsx`. Không đổi save, khóa, export, dữ liệu lưu.
- **Người dùng xác nhận (2026-12-01):** AD4 = có; giữ đường chờ và cho nối tiếp (chỉ điểm đầu cần trên biên, nay thêm "hoặc trên đường chờ"); giữ guard 500 ms.
- **Test đổi kỳ vọng (theo xác nhận trên):** `mask-cut.test.ts` và `polygon-paint.test.ts` "đường qua nhiều mask" nay kỳ vọng tách cả hai mask khi không chọn mask (trước: chỉ mask có phần đường dài nhất). Bỏ test `startPolygonId`.
- **Test mới:** `mask-cut.test.ts` +3 (hai mask r* chạm nhau tách cả hai với label không trùng; mask chỉ bị đi vào thành đường chờ riêng còn mask khác vẫn tách; nối tiếp từ thân đường chờ); `paint-subtract.test.ts` +4 (`subtractStartPoint`). `canvas-browser-check` +3: bắt đầu trên thân đường chờ rồi tách; một đường qua r1 và r2 tách cả hai, label không trùng; một lần hoàn tác khôi phục cả hai.
- **Đã kiểm chứng (trong repo):** `npm run typecheck` sạch, `npm run lint` sạch, `npx vitest run` **438 test / 42 file** qua (gồm test của Agent D đang làm song song), `npm run build` (mặc định) qua. `canvas-browser-check` **93/93** (`SKIP_PERF=1`, dev server webpack cô lập trên bản copy ngoài repo, biến DB/Blob giả, đã dừng server). Dữ liệu thật chỉ đọc (11 prelabel, 440 đường): 184/194 đường đi xuyên ≥ 2 mask tách đủ (trước 33/194), 916/929 mask bị đi xuyên được tách, chậm nhất 7,2 ms một đường.
- **Chưa kiểm chứng:** thao tác tay trong editor thật trên dữ liệu thật (mảnh nhỏ ở vùng chồng mép giữa các mask có thể cũng bị tách khi đường nối được hai biên của nó); số đo hiệu năng trình duyệt; mobile, Safari/Firefox.
- **Tài liệu đã cập nhật:** `EDITOR_PIPELINE.md` (Hợp đồng Paint (−)), `ARCHITECTURE.md` (yêu cầu 25), `PLAN_20261128_ASSIGN_REVIEW_PAINT_CUT.md` (AD4, số liệu), `CHANGELOG.md`, `CLAUDE.md` gốc (baseline).

---

## 2026-12-01 — Ảnh Cần review không vào ZIP đầy đủ và không lên Drive

- **Thay đổi:** `export-service.ts` bỏ ảnh `REVIEW` khỏi "Tải ZIP về máy" và "Cập nhật Drive" (`isUnderReview`).
  - Drive chỉ còn `DRAFT` + `DONE`.
  - ZIP đầy đủ vẫn có `UNSTARTED` kèm prelabel như trước.
  - "Tải ảnh hoàn tất" không đổi (chỉ `DONE`).
- **Kiến trúc/ảnh hưởng:**
  - Chỉ đổi bộ lọc dòng; byte ảnh/mask/JSON của ảnh còn được xuất không đổi.
  - `manifest.jsonl`, `breakpoints.jsonl`, `wart-points.jsonl`, `coco.json` bỏ dòng của ảnh `REVIEW`.
  - Không đổi schema, API, `versions/` của ADMIN hay `/versions/:id/export`.
- **Người dùng xác nhận (2026-12-01):** "không, ảnh cần review nằm trong database". Đây là câu trả lời cho câu hỏi mở ở REVIEW_AND_ASSIGNMENT §8 (2026-11-25).
- **Đã kiểm chứng:** 2 test mới trong `export-service.test.ts` (ZIP và Drive, mỗi test 4 trạng thái) đỏ trước khi sửa, xanh sau khi sửa. `npm run typecheck` sạch, `npm run lint` sạch, `npm test` 438 test / 42 file qua (gồm test đang làm của phần Paint), `npm run build` qua.
- **Chưa kiểm chứng:** Drive thật và production (không gọi export thật). Ảnh đã lên Drive rồi mới chuyển sang `REVIEW` vẫn còn file mask cũ trên Drive (không tự xóa, hạn chế đã ghi).
- **Tài liệu đã cập nhật:** `GROUND_TRUTH_EXPORT.md`, `REVIEW_AND_ASSIGNMENT.md` §2 + §8, `AGENT_GUIDE.md` §8, `CHANGELOG.md`.

---

## 2026-11-30 — Paint (−): đường mở = cắt, khép kín = trừ; điểm đầu trên biên; mảnh tách nhận label mới (Agent B, Phase 0 + 3 của PLAN_20261128)

- **Thay đổi:**
  - Paint (−) phân loại theo hình dạng, không theo số điểm nữa: đường mở (≥ 2 điểm) = **cắt**, khép về điểm đầu (≥ 3 điểm) = **trừ**.
    - Kết thúc đường mở: nhấp đúp ở điểm cuối (kể cả chỗ mới), Enter, hoặc nút **Cắt theo đường**.
    - Khép: nhấp đúp lên điểm đầu, hoặc nút **Khép kín & trừ**.
  - Điểm đầu bắt buộc trên biên mask không khóa và tự hít kể cả khi tắt nam châm; nhấp xa biên bị từ chối.
  - Mảnh tách (cắt hoặc trừ làm vỡ mask) nhận id mới + label mới cùng loại.
  - Bản nháp đường mở vẽ nét đứt, không tô.
  - Ô hướng dẫn nổi bật ở đầu sidebar phải.
- **Kiến trúc/ảnh hưởng:**
  - Mới: `src/lib/paint-subtract.ts` (+ test), `src/components/paint-subtract-hint.tsx`.
  - `mask-cut.ts`: thêm `applyPolylineCut`; `applyLineCut` thành wrapper, giữ chữ ký; thêm tùy chọn `startPolygonId`; mảnh tách được gán lại label.
  - `polygon-paint.ts`: thêm tùy chọn `closed`/`startPolygonId`; không truyền `closed` thì giữ luật cũ cho chỗ gọi cũ. Trong `subtract()`, mảnh vỡ nhận label mới.
  - `polygon-labels.ts`: thêm `createSplitLabelAllocator`, `splitPieceMeta`.
  - `editor-canvas.tsx`: sửa bằng chuỗi khớp chính xác, +120/−22 dòng.
    - Prop tùy chọn `onPaintDraftChange`, type `PaintDraftInfo`.
    - `completePolygon(options?)`; nhấp đúp điểm đầu/điểm cuối; điểm đầu hít biên bắt buộc; Enter = đường mở; vẽ đường mở.
  - `editor-workspace.tsx`: ô hướng dẫn, hai nút thay nút "Áp dụng: trừ khỏi mask", câu gợi ý, phím tắt.
  - `globals.css`: thêm khối `.paint-subtract-hint` ở cuối.
  - Trang kiểm `/canvas-browser-check`: thuộc tính ẩn `data-paint-draft`.
  - Không đổi: định dạng lưu/export/ZIP/Drive, save policy, khóa, P và Paint (+), guard 500 ms.
- **Người dùng xác nhận (2026-11-28):** D4–D8 trong PLAN_20261128 (mở = cắt bất kể số điểm, khép = trừ; điểm đầu bắt buộc trên biên; chỉ tách khi bám biên; hướng dẫn nổi bật đầu sidebar phải; mảnh tách label mới cho cả cắt và trừ).
- **Quyết định của agent, chưa xác nhận:**
  - AD1–AD3, AD5, AD6.
  - AD9: tint + viền 1 px đủ 4 cạnh, chỉnh theo coordinator 2026-11-30; chữ hổ phách đậm vì sidebar editor nền sáng.
  - Mask đích ưu tiên mask chứa điểm đầu, theo số liệu Phase 0.
  - AD4 (tách nhiều mask một lần) **không cài**, chờ người dùng duyệt.
- **Kiểm `canvas-browser-check` đổi kỳ vọng** (người dùng xác nhận 2026-11-28):
  - "Paint (−) inside a mask cuts a hole and keeps its id" → thay bằng "first click away from a boundary is rejected" (D5) và "closed on its FIRST point subtracts the enclosed area".
  - "Paint (−) across a mask splits it into two masks with the same label" → đường mở + Enter cắt r2 thành 3 mảnh có label mới; bản khép về điểm đầu trừ dải, 2 mảnh, label mới.
  - "double-click on a NEW spot only places the point" → ở Paint (−) nay cắt ngay (AD2). Kiểm cũ chuyển sang công cụ P.
  - "Paint (−) with a 2-point line splits the mask at the cut": mảnh tách nay có label mới.
  - "a second cut joining the pending one…": đường thứ hai nay bắt đầu trên biên (D5), có kỳ vọng label mới. Guard 500 ms không đổi; ô này xanh lại vì không còn nhấp lại đúng điểm vừa hoàn tất.
  - Thêm: nam châm tắt vẫn hít điểm đầu; đường mở không tô tam giác.
- **Đã kiểm chứng:**
  - `npm run typecheck` sạch; `npm run lint` sạch; `npx vitest run` **430 test / 42 file** qua (gồm test của Agent A).
  - `next build --webpack` qua, chạy trên bản copy ngoài repo để không đụng `.next` của Agent A.
  - `canvas-browser-check` **90/90** (baseline 83/84) trên dev server webpack cô lập: bản copy ngoài repo, biến DB/Blob giả, `SKIP_PERF=1`.
  - Harness dữ liệu thật (chỉ đọc): xem "Kết quả Phase 0" trong PLAN_20261128.
- **Chưa kiểm chứng:**
  - Thao tác tay trên thiết bị thật, dữ liệu thật trong trình duyệt, editor thật (lưu/khóa) với ô hướng dẫn.
  - `npm run build` mặc định (Turbopack) trong repo.
  - Số đo hiệu năng của `canvas-browser-check` (đã chạy với `SKIP_PERF=1`).
  - Mobile; Safari/Firefox.
- **Tài liệu đã cập nhật:** EDITOR_PIPELINE (Hợp đồng Paint (−), ngoại lệ Magnet), ARCHITECTURE (yêu cầu 25 → đã cài đặt), AGENT_GUIDE §6, PLAN_20261128 (Kết quả Phase 0, AD9), CHANGELOG, baseline trong CLAUDE.md gốc và ENGINEERING_POLICY.

---

## 2026-12-01 — Hiển thị phân công nhóm/ảnh, nút Review từng thẻ, tab Cần review / Hoàn thành toàn dự án (Agent A, Phase 1–2 của PLAN_20261128)

- **Thay đổi:**
  - Thẻ ảnh hiện người làm theo hai nguồn: chip Giao riêng / Cả nhóm / Chưa có người làm. Thẻ nhóm hiện "Cả nhóm" + "Giao riêng: tên · N ảnh", không còn "Chưa giao cho ai" khi còn ảnh giao riêng. Từ ngữ thống nhất (Phân công nhóm, Giao riêng, Bỏ giao riêng) và câu giải thích quyền cộng dồn ở thanh giao riêng/hộp thoại nhóm.
  - Nút **Review** trên mọi thẻ ảnh → `/review/:id` (chỉ xem, không đổi trạng thái). Trang `/review` ghi rõ theo trạng thái; chỉ ảnh Cần review có Đạt / Cần sửa.
  - Trang tổng quan Home có tab **Theo nhóm · Cần review (n) · Hoàn thành (n)** xuyên mọi nhóm có quyền xem; nhớ tab theo dự án.
- **Kiến trúc/ảnh hưởng:**
  - Mới: `src/lib/assignment-display.ts`, `src/lib/home-filters.ts` (hàm thuần).
  - `FileGroupSummary.frameAssignees?` (tùy chọn, chỉ ADMIN); `group-service.listGroups` thêm một truy vấn và `isAdminAccount` chạy song song trong `Promise.all` (không thêm vòng tuần tự).
  - `GET /files` thêm `grouped=1`.
  - Sửa `dashboard.tsx`, `file-assign-bar.tsx`, `group-assign-dialog.tsx`, `review-workspace.tsx`, `globals.css` (một khối CSS mới).
  - **Không đổi** `access-service.ts`, quyền, schema, lock, save, export.
- **Người dùng xác nhận (2026-11-28):** D1 (giữ quyền cộng dồn, sửa hiển thị), D2 (Review không đổi trạng thái), D3 (tab toàn dự án ở Home).
- **Quyết định của agent, chưa xác nhận:**
  - AD7: Review trên mọi thẻ, gộp nút Duyệt cũ.
  - AD8: `grouped=1`.
  - Lệch plan: người không phải ADMIN **không có** trường `frameAssignees` (plan ghi `[]`), để kỳ vọng `toEqual` của test cũ `file-assignment-service.test.ts` giữ nguyên.
- **Đã kiểm chứng:**
  - Test mới: `assignment-display.test.ts` (11), `home-filters.test.ts` (5), 3 test trong `file-assignment-service.test.ts` (`frameAssignees` cho ADMIN/không có cho người khác, bỏ giao nhóm vẫn còn người giao riêng, `grouped=1` + quyền). Test cũ giữ nguyên kỳ vọng.
  - 4 cổng trên working tree 2026-12-01 (gồm phần đang làm của Agent B): `npm run typecheck` sạch, `npm run lint` sạch, `npm test` **430 test / 42 file** qua, `npm run build` qua.
  - E2E Chrome headless cô lập (PGlite + filesystem tạm ngoài repo, `/api/health` `database:false`, `blob:false`): **28/28** qua.
    - S1–S3 của plan.
    - Review ảnh Hoàn thành: 0 request khóa/lưu/duyệt, vẫn DONE, quay về đúng tab.
    - Đạt trên ảnh Cần review: đúng 1 request, DONE.
    - Tab toàn dự án đúng cho ADMIN và chỉ ảnh có quyền cho người gán nhãn.
    - Không lỗi console.
- **Chưa kiểm chứng:** Postgres/Neon thật (truy vấn `frameAssignees` trên bảng lớn), dữ liệu production, màn hẹp/mobile, Safari/Firefox; chưa xem ảnh chụp giao diện bằng mắt ngoài 1 ảnh chụp tab Hoàn thành.
- **Tài liệu đã cập nhật:** ARCHITECTURE (yêu cầu 23–24, bảng API), REVIEW_AND_ASSIGNMENT §1, §3.4, §4, GROUPS_AND_IMPORT §4, AGENT_GUIDE §6.

---

## 2026-11-28 — Rà soát phân công/Review/Paint (−) và kế hoạch thực thi (chưa đổi code)

- **Thay đổi:** chỉ tài liệu. Thêm [PLAN_20261128_ASSIGN_REVIEW_PAINT_CUT.md](PLAN_20261128_ASSIGN_REVIEW_PAINT_CUT.md) (rà soát + kiến trúc + các pha cho agent thực thi), yêu cầu 23–25 trong ARCHITECTURE (ghi là kế hoạch), một dòng mục lục.
- **Rà soát, phát hiện chính:**
  - Phân công: backend đúng thiết kế cộng dồn. Thẻ nhóm chỉ đọc phân công nhóm, thẻ ảnh chỉ đọc phân công riêng, nên bỏ giao nhóm thì thẻ nhóm ghi "Chưa giao cho ai" dù còn ảnh giao riêng, và ảnh giao qua nhóm ghi "Chưa giao riêng".
  - Trạng thái: `saveDraft` luôn đặt `DRAFT`. Mở ảnh Hoàn thành trong editor rồi có lần lưu (kể cả lưu ngầm sau khi vector hóa mask raster) sẽ hạ về Bản nháp. Trang `/review` không khóa và không lưu, nên dùng làm đích cho nút Review.
  - Paint (−): bản nháp 2 điểm + con trỏ được vẽ thành tam giác đỏ tô kín; "nhấp điểm đầu, nhấp đúp điểm cuối" không cắt; phân loại theo số điểm. Giả thuyết trên dữ liệu thật (một mask đích, mask tự chạm) cần đo ở Phase 0.
- **Người dùng xác nhận (2026-11-28):** giữ quyền cộng dồn, sửa hiển thị; nút Review từng thẻ không đổi trạng thái; tab Cần review/Hoàn thành toàn dự án; Paint (−) đường mở = cắt (mọi số điểm), khép kín = trừ; điểm đầu bắt buộc trên biên (tự hít kể cả khi tắt nam châm); chỉ tách khi bám biên; hướng dẫn nổi bật đầu sidebar phải; mảnh tách (cắt và trừ) nhận id mới + label mới.
- **Quyết định của agent, chưa xác nhận:** AD1–AD9 trong kế hoạch (nổi bật: nhấp đúp điểm đầu = khép kín; tham số `grouped=1`; tách nhiều mask một lần chỉ làm sau khi người dùng duyệt số liệu Phase 0).
- **Đã kiểm chứng:** không chạy lệnh nào (không đổi code). Phát hiện dựa trên đọc code tại `927ee87`.
- **Chưa kiểm chứng:** mọi giả thuyết đánh dấu "giả thuyết" trong kế hoạch, đặc biệt lưu ngầm khi mở editor và lỗi đường cắt trên dữ liệu thật.
- **Tài liệu đã cập nhật:** `PLAN_20261128_ASSIGN_REVIEW_PAINT_CUT.md` (mới), `ARCHITECTURE.md` (yêu cầu 23–25), `README.md`, `CHANGELOG.md`.

---

## 2026-11-25 — Tab Review trong editor; rà soát luồng duyệt

- **Thay đổi:**
  - Editor có thêm tab **Review** cạnh "Vùng chọn". Mọi tài khoản đổi qua lại tại chỗ được. Nút "‹ Quay lại" cạnh **Hoàn tất & Tiếp theo** đổi thành **Review**; về danh sách vẫn bằng icon thư mục.
  - Tab Review: canvas chỉ xem, 3 chế độ màu (Theo label · Xanh – Đỏ · Nóng – Lạnh), số mask/label `r*`/`w*`, **Đạt & Tiếp theo** (mở ảnh chờ duyệt kế tiếp ở tab Review) và **Cần sửa** (ở lại ảnh, về tab Gán nhãn để sửa). Ảnh đã Hoàn thành thì nút chính là **Ảnh cần duyệt tiếp theo**.
  - **Hoàn tất & Tiếp theo không đổi** (→ Cần review, sang ảnh chưa xong kế tiếp).
  - `/editor/:id?tab=review` mở thẳng tab Review.
- **Kiến trúc/ảnh hưởng:**
  - `reviewAnnotation(fileId, userId, decision, revision, lockToken?)` cho phép `APPROVE` ảnh `DRAFT` **chỉ khi** có lock token hợp lệ của chính người đó. Route `/api/files/:id/review` đọc header `X-Annotation-Lock-Token`, header mà `apiFetch` vốn đã gửi. Luật cũ cho trang `/review` (không có khóa) giữ nguyên.
  - Không đổi schema, save policy, mô hình khóa hay export.
  - Mới: `src/components/review-color-controls.tsx`, dùng chung giữa `review-workspace.tsx` và `editor-workspace.tsx` (trang `/review` chỉ refactor, hành vi giữ nguyên).
  - `editor-workspace.tsx` thêm state `panelTab`/`fileState`/`colorMode`, không viết lại luồng cũ. `editor/[fileId]/page.tsx` đọc `searchParams`. `globals.css` thêm 2 dòng.
- **Rà soát (không đổi code):**
  - Tài liệu cũ ghi ảnh `REVIEW` không có trong ZIP đầy đủ/Drive. Thực tế `export-service.ts` lấy mọi ảnh trừ `UNSTARTED`; đã sửa tài liệu, chờ người dùng xác nhận hành vi.
  - Mở ảnh `REVIEW` bằng "Chỉnh sửa lại" giữ khóa, nên người duyệt nhận 423. Một lần lưu đưa ảnh về `DRAFT` (đúng sơ đồ trạng thái). Tab Review hiện rõ trạng thái này.
- **Người dùng xác nhận (2026-11-25):** đổi tab ngay trong editor (không sang trang khác); cho **Đạt thẳng từ Bản nháp**; **giữ cả** nút Duyệt ở Home và trang `/review`.
- **Quyết định của agent, chưa được xác nhận:**
  - Tab Review dùng "Đạt & Tiếp theo" thay cho Hoàn tất, để không đưa ảnh vừa Đạt về lại Cần review.
  - Cần sửa ở lại ảnh và về tab Gán nhãn.
  - Phím công cụ vẽ quay về Gán nhãn.
  - Đạt từ Bản nháp không tạo version "Hoàn tất".
- **Đã kiểm chứng:**
  - `npm run typecheck`, `npm run lint` sạch; `npm test` 392 test / 39 file qua; `npm run build` qua.
  - `canvas-browser-check`: 83/84, đúng như baseline 2026-11-24. Ô đỏ duy nhất vẫn là kịch bản đường cắt thứ hai (guard 500 ms, chờ người dùng quyết, §8); không có ô đỏ mới.
  - E2E cô lập Chrome headless (PGlite/filesystem tạm, `/api/health` `database:false`, `blob:false`) 30/30. Chi tiết: [REVIEW_AND_ASSIGNMENT.md](REVIEW_AND_ASSIGNMENT.md) §7b.
- **Chưa kiểm chứng:** dữ liệu/Postgres/production thật; mobile; Safari/Firefox; tab Review ở chế độ chỉ xem; ANNOTATOR/REVIEWER trên trình duyệt. Chưa commit, chưa deploy.
- **Tài liệu đã cập nhật:** REVIEW_AND_ASSIGNMENT (R5, §2, §4b, §5, §7b, §8), ARCHITECTURE (yêu cầu 22, sơ đồ, §8), EDITOR_PIPELINE, AGENT_GUIDE (impact map), CHANGELOG.

---

## 2026-11-24 — Giao và bỏ giao ảnh trên trang admin

- ADMIN có thể giao lại ảnh, bỏ giao ngay trên thẻ hoặc bỏ giao hàng loạt trong nhóm. Tách thao tác bỏ chọn khỏi bỏ giao và giới hạn lựa chọn theo trang, nhóm và bộ lọc.
- Dùng bảng `assignments` hiện có. Server kiểm quyền ADMIN, khóa hàng theo thứ tự ID, xử lý cả lô trong một transaction và đếm số ảnh thực sự được bỏ giao. Người được giao cả nhóm vẫn có quyền theo nhóm.
- “Làm ảnh tiếp theo” lọc theo người phụ trách trước khi phân trang. Ảnh được giao cho chính người dùng được ưu tiên.
- Bản phát hành qua 370 kiểm thử Vitest, typecheck, lint và build. Chrome trên dữ liệu PGlite cô lập đã kiểm tra giao lại, lưu qua tải lại trang, bỏ giao từng ảnh và hàng loạt, đổi trang, thử lại sau lỗi, quyền của người nhận và bố cục rộng 375 px.

## 2026-11-24 — Giao việc theo từng ảnh, trang duyệt `/review` với lớp phủ Xanh – Đỏ / Nóng – Lạnh

- **Người dùng yêu cầu (2026-11-24):**
  - Cho phép admin giao việc ở mức từng ảnh.
  - Bổ sung chức năng review: nút lớp phủ tách nhanh 2 màu xanh – đỏ (gradient gần nhau), chỉ cho u vấu và vết gợn; một nút tách theo nóng – lạnh, trong đó từng loại khác màu theo nhóm nóng – lạnh.
  - Explore code và cập nhật SAD trước khi thực hiện. Thiết kế đã được ghi vào `REVIEW_AND_ASSIGNMENT.md` và `ARCHITECTURE.md` (yêu cầu 19–21) trước khi code.
- **Thay đổi:**
  - *Phân công theo ảnh:* `PUT /api/projects/:id/files/assignee` + `file-assignment-service.ts`, ghi vào bảng `assignments` có sẵn. Không đổi schema.
  - *Quyền:* `access-service` thêm nhánh "ảnh được giao riêng" vào `FILE_ACCESS_SQL`/`GROUP_ACCESS_SQL` và thêm `PROJECT_ACCESS_SQL`, dùng cho route `projects` và `completed-export-service`. Cả ba vẫn nhận đúng 2 tham số. `listGroups` chỉ đếm ảnh trong quyền.
  - *Home (ADMIN):* ô chọn ảnh (chip góc trên phải ảnh, theo yêu cầu người dùng sau lần xem đầu: checkbox cũ bị rule `input { width:100% }` kéo giãn thành một hàng riêng) + thanh giao riêng (`file-assign-bar.tsx`), dòng "Phụ trách / Giao riêng cho bạn". "Làm ảnh tiếp theo" bỏ qua ảnh giao riêng cho người khác, như Done & Next.
  - *Trang duyệt:* trang `/review/[fileId]` (`review-workspace.tsx`), chỉ xem, không khóa, Đạt / Cần sửa. Trước đó dashboard đã trỏ tới trang này nhưng trang chưa có (404).
  - *Màu lớp phủ:* `review-colors.ts` (`overlayColor`, `reviewLabelSummary`). Canvas nhận prop tùy chọn `colorMode`, mặc định `'label'`.
  - `ErrorCode` thêm `INVALID_REVIEW`, `NOT_IN_REVIEW` (mã mà route duyệt ngày 2026-11-17 đã trả).
  - Trang `/canvas-browser-check` thêm nút màu cố định ở góc; script thêm 3 kiểm tra.
- **Kiến trúc/ảnh hưởng:**
  - Quyền xem cộng thêm. Người được giao cả nhóm và ADMIN giữ nguyên số liệu/kết quả (kỳ vọng cũ của `group-access.test.ts` không đổi).
  - Lock, save policy, export/ZIP/Drive, version không đổi. Editor không truyền `colorMode` nên vẫn chỉ có màu theo label.
  - Dữ liệu production: bảng `assignments` chỉ có hàng khi ADMIN bấm Giao; không có migration.
- **Giả định của agent (chờ người dùng xác nhận):**
  - `r*` = đỏ/nóng, `w*` = xanh/lạnh; "xanh" = xanh dương, để không chìm vào nền khổ qua xanh lá.
  - Mỗi ảnh một người phụ trách; chỉ giao riêng ảnh đã có nhóm.
  - Trang duyệt mặc định mở Xanh – Đỏ.
  - Ảnh `REVIEW` vẫn không nằm trong ZIP đầy đủ/Drive (bộ lọc DRAFT + DONE không đổi).
- **Đã kiểm chứng:**
  - `npm run typecheck`, `npm run lint` sạch; `npm test` **387 test / 39 file** (trước 368 / 37); `npm run build` qua.
  - `canvas-browser-check` 83/84: 3 kiểm tra màu mới qua; kiểm tra đỏ là đường cắt thứ hai của phần nhấp đúp 2026-11-17, do guard 500 ms gặp nhịp script; chèn thêm 300 ms thì 84/84 — chi tiết ở REVIEW_AND_ASSIGNMENT §7.
  - E2E Chrome headless trên PGlite + filesystem cô lập: **32/32** (giao riêng trên Home, người được giao chỉ thấy đúng ảnh, 403 trang duyệt ngoài phạm vi, 3 chế độ màu khác nhau trên canvas thật, không khóa/không lưu, Đạt → DONE).
- **Chưa kiểm chứng:** dữ liệu/ảnh thật, Postgres/Neon thật, mobile/Safari/Firefox, "Cần sửa" và "Ảnh cần duyệt tiếp theo" trên trình duyệt. Chưa commit/deploy.
- **Tài liệu:** REVIEW_AND_ASSIGNMENT (mới), ARCHITECTURE (yêu cầu 19–21, bản đồ code, API, mục kiến trúc, việc còn lại §8), GROUPS_AND_IMPORT §2–§4, EDITOR_PIPELINE (lớp phủ), AGENT_GUIDE (bản đồ ảnh hưởng, bẫy §8), README, ENGINEERING_POLICY/CLAUDE.md (baseline).

## 2026-11-17 — Hoàn tất bằng nhấp đúp tự đếm ở pointerdown (đường cắt 2 điểm của chế độ trừ không hoàn tất được)

- **Người dùng báo:** chế độ trừ (−) với đúng 2 điểm không hoàn tất được; muốn nhấp đúp lên BẤT KỲ điểm nào của bản nháp là hoàn tất và thực hiện trim.
- **Nguyên nhân (tái hiện bằng chuỗi nhấp thật trên Chrome headless, trước khi sửa):**
  1. Chấm điểm rồi nhấp đúp NGAY lên nó bị trình duyệt gộp thành chuỗi clickCount 1-2-3: `dblclick` nổ ở cú thứ hai — lúc điểm vừa sinh ra, giống hệt nhấp đúp ở chỗ trống nên bị guard chặn — còn cú thứ ba không sinh `dblclick`. Thao tác tự nhiên nhất vì thế không bao giờ hoàn tất. Kiểm trình duyệt cũ gửi chuỗi 1 rồi 1-2 (có nghỉ) nên không bắt được.
  2. Tầm "trúng điểm" 12 px nhỏ hơn tầm neo 14 px: điểm bị neo kéo đi 13 px thì nhấp lại đúng chỗ cũ không được coi là trúng (có lúc còn chấm thêm điểm trùng).
- **Thay đổi (`editor-canvas.tsx`):** bỏ phụ thuộc vào sự kiện `dblclick`; `onPointerDown` tự đếm số lần nhấp trúng cùng một điểm đã chấm (`draftTouchRef`), hai lần trong `DOUBLE_CLICK_MS` (500 ms) thì gọi `completePolygon`. Cú nhấp TẠO điểm không tính là trúng nên nhấp đúp ở chỗ trống vẫn chỉ để lại một điểm (rule 2026-11-06/2026-11-16 giữ nguyên). Tầm trúng = tầm neo (14 px màn hình). Cú nhấp thừa ngay sau khi hoàn tất tại cùng chỗ bị bỏ qua (không chấm điểm mồ côi). `onDoubleClick` của công cụ vẽ chỉ còn chặn mặc định. Áp dụng chung cho P và Paint (+/−).
- **Kiến trúc/ảnh hưởng:** chỉ đổi cách nhận biết nhấp đúp trên bản nháp; lõi trim/cắt (`polygon-paint`, `mask-cut`) không đổi. Enter và nút Áp dụng/Hoàn tất như cũ.
- **Đã kiểm chứng:** 8 kịch bản chuỗi nhấp thật (script dò tạm) — trước sửa 3 ca hỏng, sau sửa đúng cả 8: chấm-nghỉ-nhấp đúp, chấm rồi nhấp đúp ngay (1-2-3), nhấp đúp lên điểm đầu, điểm neo lệch 13 px, polygon trừ ≥ 3 điểm, P 3 điểm, và hai ca nhấp đúp chỗ trống KHÔNG hoàn tất. 4 cổng xanh (359 test / 36 file, build qua); `canvas-browser-check` **81/81** (5 kiểm mới dùng chuỗi clickCount thật).
- **Chưa kiểm chứng:** editor thật với chuột thật (kiểm trên Chrome headless qua DevTools Protocol), thiết bị cảm ứng/bút. **Bản đang chạy production (`a9444b5`) vẫn còn lỗi này** cho tới khi thay đổi được commit + deploy.
- **Tài liệu:** EDITOR_PIPELINE (Hợp đồng vẽ polygon), AGENT_GUIDE §8, baseline.

## 2026-11-17 — Tải riêng ảnh hoàn tất kèm polygon/COCO JSON

- **Người dùng xác nhận (2026-11-16):** nút cạnh Tải ZIP, dùng cho toàn bộ vai trò, chỉ ảnh hoàn tất kèm polygon COCO JSON và ảnh gốc; kiểm tra phụ thuộc/rule/context/test rồi deploy master; không thực hiện lại những phần đã có.
- **Thay đổi:** nút **Tải ảnh hoàn tất** ở Home có trạng thái đang tạo ZIP và thông báo lỗi. Endpoint riêng `/api/projects/:projectId/export/completed`, service riêng lọc annotation hiện tại DONE trong quyền nhóm (vai trò từ DB), không dùng version lịch sử hay trạng thái/bộ lọc trên trình duyệt. Gói có `coco.json`, ảnh gốc nguyên byte và JSON polygon nguyên nodes/holes/ID/label/meta. Response stream ZIP; kiểm mọi asset trước khi gửi để không xuất gói thiếu dữ liệu.
- **Tương thích:** ZIP đầy đủ, Drive DRAFT/DONE, lịch sử version, save/lock, IndexedDB, schema và dependency giữ nguyên. Dùng lại `cocoInstance`/`rasterizePolygons`; không tự vector hóa hoặc xuất polygon lỗi thời. Raster/reset cũ chưa có polygon hiện hành báo rõ ảnh cần lưu/Hoàn tất lại; polygon set rỗng đã lưu vẫn hợp lệ.
- **Đã kiểm chứng trước release:** `npm run typecheck`, `npm test` **359 test / 36 file**, `npm run lint`, `npm run build` qua. 13 test mới: service/route trên PGlite memory + mock asset và client binary/lỗi HTTP/offline. Chrome headless trên DB/filesystem cô lập: cả ADMIN/ANNOTATOR/REVIEWER nhìn thấy nút cạnh ZIP, click tải thật và giải nén đúng DONE/ảnh/vector, lỗi hiện ở Home, nút được mở lại, không có request ghi dữ liệu/Drive hoặc runtime exception; xem ảnh desktop và mobile 390 px. `canvas-browser-check` **76/76** qua cho phần Trim đã tồn tại (giữ nguyên, không làm lại).
- **Chưa kiểm chứng:** tải gói bằng tài khoản/dữ liệu production thật, tập ảnh lớn và thao tác tay trên thiết bị thật. Bộ kiểm local dùng dữ liệu giả; không đụng annotation/Blob/Drive production. Trạng thái deploy xác nhận riêng qua Vercel sau push master.
- **Tài liệu:** ARCHITECTURE, EDITOR_PIPELINE, GROUND_TRUTH_EXPORT, AGENT_GUIDE, ENGINEERING_POLICY và CLAUDE.md.

## 2026-11-16 (bổ sung 4) — Chế độ trừ (−): sửa "không hoàn tất được polygon", đường cắt tách mask + đường chờ

- **Người dùng xác nhận (spec "Debug & Improve Polygon Trim Mode" 2026-11-16):** polygon trừ loại phần giao khỏi mask (một phần / thành lỗ / chia nhiều mảnh / xóa hết); đường 2 điểm trên biên chia mask không khe hở; chỉ cấp ID mới khi mask thực sự phân tách (đường chưa kín được giữ chờ, nhiều đường kết hợp mới tách); mảnh lớn nhất giữ ID; mask khác không đổi.
- **Phase 1 — nguyên nhân "không hoàn tất được polygon ở chế độ trừ":** `applyPolygonPaint` từ chối cả thao tác khi BẤT KỲ mask nào gần vùng vẽ có `polygonGeometry` null (tự chạm/tự cắt, ≈26 % polygon prelabel thật). Đo trên `drive/prelabel-production` (chỉ đọc): **228/440 lần trừ (52 %) bị từ chối** → sau sửa **440/440**. Trang giả lập không lộ lỗi vì toàn mask hợp lệ. Sửa: dùng `maskClipGeometry` (hình học đã sửa), mask không có diện tích thì bỏ qua.
- **Phase 2:** phép trừ đã hỗ trợ nhiều thành phần/lỗ từ trước; trên dữ liệu thật sau sửa: không mask ngoài vùng nào đổi, không trùng ID, diện tích không tăng.
- **Phase 3–4 — `src/lib/mask-cut.ts` (mới):** đường cắt 2 điểm đánh giá trên đồ thị cùng các đường chờ; tách lặp theo đường đi nối hai đỉnh biên; mask lõm ra 3+ mảnh; đầu mút được đưa về biên/đường chờ trong dung sai; mảnh lớn nhất giữ id gốc. Dùng lại lõi `splitPolygonWithCut` (export thêm `segmentIntersection`). `polygon-paint` ủy quyền nhánh 2 điểm; canvas giữ `pendingCutsRef` (vẽ nét đỏ đứt, Esc bỏ), đường chờ không tạo bước history. Đo dữ liệu thật: **438/440 đường cắt tách được** (trước 402), diện tích bảo toàn 100 %, ID gốc luôn được giữ.
- **Quyết định của agent:** nhãn/meta của mảnh tách giữ nguyên (id mới, nhãn cũ — theo rule 2026-11-12); mask đích khi đường qua nhiều mask = mask đang chọn, không thì mask chứa nhiều đường nhất; mask tự chạm khi bị trừ được tách tại điểm thắt (hai vùng chỉ chạm nhau một điểm vốn không liên thông về diện tích).
- **Giới hạn báo rõ (ràng buộc 6 của spec):** đường chờ chỉ sống trong phiên (không lưu, không undo) vì mô hình polygon không biểu diễn được khe rộng 0; đường cắt chạm lỗ bị từ chối; công cụ cắt (kéo kéo) giữ hành vi cũ.
- **Sửa test flaky phát hiện khi chuẩn bị deploy:** mốc 2 giây cứng trong `geometry-primitives.test.ts` → đo tỉ lệ 2 000/20 000 đỉnh; property test cửa sổ có timeout 60 s. Test `api-client` (gzip 20 000 node, có sẵn) vẫn có thể quá 20 s khi máy quá tải — không thuộc thay đổi này.
- **Đã kiểm chứng:** 4 cổng xanh — **346 test / 35 file** (12 test `mask-cut`, 5 test mới trong `polygon-paint`); build qua; `canvas-browser-check` **76/76** (3 kiểm mới: đường dở giữ chờ không tạo mask, đường thứ hai nối vào mới tách và một mảnh giữ id gốc, undo).
- **Chưa kiểm chứng:** thao tác tay trên editor thật với dữ liệu thật; lưu + tải lại sau khi tách (định dạng lưu không đổi — mảnh tách là polygon thường — nhưng chưa chạy qua DB).
- **Tài liệu:** EDITOR_PIPELINE (Hợp đồng Paint, mục (−)), ARCHITECTURE (bảng file), baseline.

## 2026-11-16 (bổ sung 3) — Sidebar trái: minimap + công cụ hiển thị ảnh (độ sáng, làm rõ biên, đặt lại)

- **Người dùng xác nhận (hỏi–đáp 2026-11-16):**
  - Sidebar trái thêm **minimap**: góc nhìn canvas thu nhỏ, khung đỏ là vùng đang nhìn, **kéo/bấm để pan** canvas chính, thanh trượt chỉnh thu-phóng của riêng minimap.
  - Bỏ chữ "Dự án chú thích / Bộ dữ liệu hiện tại" và nút "Hàng đợi tệp"; **giữ icon folder nhỏ** để quay lại danh sách; list tệp thu gọn.
  - Nút Lớp phủ / Magnet / độ mờ chuyển từ nổi trên canvas vào **dưới minimap**.
  - Thanh chỉnh **độ sáng** + **làm rõ biên (unsharp mask)** + nút **"Đặt lại ảnh gốc"**; chỉ đổi hiển thị, chọn thuật toán không gây lag.
- **Thay đổi:**
  - `editor-canvas.tsx`: props `brightness` (CSS filter GPU trên riêng lớp stage), `edgeStrength` (unsharp mask `ảnh + k×(ảnh − blur 2 px)`, tính MỘT LẦN khi đổi, debounce 200 ms, thay nguồn stage + pyramid), `onViewChange` (gọi trong `renderView`/`fit`), handle `panTo(x, y)`. Đổi file giữ thiết lập (áp lại sau khi ảnh tải).
  - `canvas-minimap.tsx` (mới): hiển thị bằng `<img>` ảnh gốc + khung đỏ, không canvas phụ, không vẽ theo frame.
  - `editor-workspace.tsx`: sidebar mới; `globals.css`: bỏ các rule nút nổi (`.overlay-controls`), thêm khối sidebar; list tệp gọn hơn.
- **Kiến trúc/ảnh hưởng:** không đổi schema/API/lưu/export; mask và PNG xuất ra không bị ảnh hưởng bởi chỉnh hiển thị. Trên màn hình hẹp (media ẩn sidebar) các nút Lớp phủ/Magnet không còn hiện — trước chúng nổi trên canvas; chưa xử lý, báo rõ.
- **Đã kiểm chứng:** 4 cổng xanh (330 test / 34 file; build qua); `canvas-browser-check` **73/73** trên cảnh mới `?photo=1` (ảnh hai nửa xám): độ sáng 60 % làm tối lớp ảnh, đặt lại trả đúng pixel gốc, unsharp overshoot đúng hai phía ranh còn vùng phẳng giữ nguyên, polygon không bị đụng, minimap thu khung khi zoom và bấm minimap pan canvas mà zoom giữ nguyên.
- **Chưa kiểm chứng:** editor thật (đăng nhập + DB), ảnh khổ qua thật (unsharp trên ảnh 12 Mpx ước ~0.5 s mỗi lần chỉnh — một lần, có debounce), mobile.
- **Tài liệu:** EDITOR_RENDERING §3, ARCHITECTURE (bảng file), baseline ENGINEERING_POLICY + `../CLAUDE.md`.

## 2026-11-16 (bổ sung 2) — Nhấp đúp lên BẤT KỲ điểm nào hoàn tất polygon (gỡ kẹt đường cắt 2 điểm)

- **Người dùng xác nhận:** đường cắt 2 điểm "vẫn không hoạt động" vì chỉ hoàn tất được khi nhấp đúp vào điểm chấm từ trước (thực tế là điểm bắt đầu); yêu cầu nhấp đúp vào bất kỳ điểm nào cũng hoàn tất, rồi từ hình đó mới chạy tách/trừ mask.
- **Nguyên nhân:** guard "điểm vừa chấm" theo ngưỡng 600 ms (2026-11-06, để nhấp đúp ở chỗ trống không tự hoàn tất) chặn luôn nhấp đúp lên điểm vừa vẽ xong — với đường cắt 2 điểm thì điểm cuối luôn "vừa vẽ", nên chuột không áp dụng được (chỉ Enter/nút chạy).
- **Thay đổi (`editor-canvas.tsx`):** thay ngưỡng thời gian bằng đếm số lần nhấp trúng lại điểm vừa thêm (`retouches`): cú nhấp đúp ở chỗ trống tự tạo điểm rồi trúng lại đúng một lần → không hoàn tất; nhấp đúp lên điểm có sẵn (kể cả vừa chấm xong) đi qua ≥ 2 lần trúng → hoàn tất. Chấm điểm thứ 2 ở Paint (−) hiện gợi ý cách áp dụng đường cắt. Không thêm module vẽ riêng: bản nháp dùng chung P/Paint giữ nguyên, chỉ rule hoàn tất sai.
- **Đã kiểm chứng:** 4 cổng xanh (330 test / 34 file, build qua); `canvas-browser-check` **65/65** — kiểm đường cắt đổi sang áp dụng bằng nhấp đúp lên chính điểm vừa chấm; "double-click on empty space never finalizes" và "double-click on a point finishes along the free boundary" (điểm chấm từ trước) vẫn qua nguyên.
- **Chưa kiểm chứng:** thao tác tay trên editor thật.
- **Tài liệu:** EDITOR_PIPELINE (Hợp đồng vẽ polygon).

## 2026-11-16 (bổ sung) — Paint (−): đường cắt 2 điểm tách mask

- **Người dùng xác nhận:** trong Paint (−), chấm đúng 2 điểm thành một đường xuyên qua mask (hai điểm trên biên nhờ neo) rồi áp dụng thì mask được TÁCH làm hai tại đường đó, mỗi mảnh nhận thêm điểm tại hai giao với biên.
- **Thay đổi:** `applyPolygonPaint` nhánh `subtract` + 2 điểm → `cutWithLine`, dùng chung lõi công cụ cắt (`resolvePolygonCut`); qua nhiều mask thì ưu tiên mask duy nhất đang chọn, không thì báo chọn. `completePolygon` cho hoàn tất 2 điểm ở Paint (−) (Enter/nhấp đúp/nút). Gợi ý panel ghi rõ.
- **Sửa chung (quyết định của agent):** `splitPolygonWithCut` trước nay làm rơi **lỗ** im lặng (cả ở công cụ cắt): nay lỗ đi theo mảnh chứa nó, đường cắt chạm lỗ thì từ chối với lý do rõ; `resolvePolygonCut` giữ lý do từ chối cụ thể thay vì câu "chưa nhận diện được" chung.
- **Đã kiểm chứng:** 4 cổng xanh — **330 test / 34 file** (7 test đường cắt: xuyên qua, điểm trên biên, lỗ theo mảnh/chạm lỗ từ chối, nhiều mask + selection, không xuyên, mask khóa, chế độ + không cắt); build qua; `canvas-browser-check` **65/65** (thêm 2 kiểm: tách bằng 2 điểm, undo khôi phục).
- **Chưa kiểm chứng:** thao tác tay trên editor thật. Còn mở: render tăng dần cho Paint.
- **Tài liệu:** EDITOR_PIPELINE (Hợp đồng Paint, mục (−)), baseline ENGINEERING_POLICY + `../CLAUDE.md`.

## 2026-11-16 — Nút magnet tắt mọi hít tự động, Shift = chèn điểm (không hoàn tất), tự hoàn thiện chạy được trên dữ liệu thật

- **Người dùng xác nhận:**
  - **Magnet:** nút nam châm từng chỉ tắt magnet khi kéo node nên bị báo "KHÔNG TẮT ĐƯỢC" (chấm điểm bằng P/Paint vẫn hít vào biên). Chốt qua hỏi–đáp: nút tắt **mọi hít tự động** — magnet kéo node + neo khi chấm điểm + vòng chỉ báo khi rê; giữ Shift và công cụ Neo (A) vẫn hít vì là thao tác chủ động. Magnet "hơi mạnh": bán kính 10 → **6 px màn hình** (`MAGNET_RADIUS`).
  - **Shift khi đang vẽ (spec người dùng gửi 2026-11-16):** `Shift = tự hoàn thiện đường viền`, `nhấp đúp lên điểm = hoàn tất` — hai việc độc lập. Nhấn phím Shift CHÈN ngay các điểm bám biên vào bản nháp (trước đây chỉ xem trước, thả Shift là mất nên bị coi là "không hoạt động"); không hoàn tất, không khóa chỉnh sửa; thả Shift giữ điểm; nhấn lại không tạo điểm trùng; nhấp đúp vùng trống không hoàn tất; `blur` dọn xem trước.
  - **Tự hoàn thiện "đè Shift bị treo" trên dữ liệu thật:** sửa bằng cửa sổ cục bộ (xem dưới).
- **Thay đổi:**
  - `editor-canvas.tsx`: cổng chung `autoSnapTarget` (mọi hít tự động đi qua cờ magnet); `MAGNET_RADIUS = 6`; `insertAutoComplete` dùng chung cho Shift + nhấp và **nhấn phím Shift** (keydown chèn, keyup chỉ dọn xem trước, window `blur` dọn xem trước); thất bại khi nhấn phím thì im lặng (`quiet`) để không spam thông báo khi nhấn lại tại chỗ.
  - `src/lib/mask-anchor.ts`: mô hình biên theo **cửa sổ cục bộ** (lề 64 px, lưới 128 px) — chỉ hợp các mask của nhóm giao cửa sổ; cạnh chạm mask nhóm ngoài cửa sổ bị chặn; phần chồng đo trên hợp con cache theo hộp bao ứng viên; kết quả chỉ được nhận khi chắc chắn trùng kết quả cả nhóm, không thì nới một lần rồi dùng cả nhóm; thêm cờ `exhaustive` (chỉ test dùng); `topmostMaskAt` lọc trước theo hộp bao.
  - `src/lib/geometry-primitives.ts`: `maskClipGeometry` — mask tự chạm/tự cắt (≈26 % polygon prelabel vector hóa, đo trên `drive/prelabel-production`, chỉ đọc) được sửa qua một lần union luật non-zero để vẫn neo/đi biên được.
- **Quyết định của agent:** hai lớp bảo vệ cửa sổ (cạnh chặn + kiểm tra mask thiếu theo hộp bao) dự phòng lẫn nhau: tắt một lớp property test vẫn qua, tắt cả hai thì đổ — chấp nhận vì lớp chặn còn là tối ưu hiệu năng lớn (bỏ nó: rê 5.4 → 350 ms/lần do phải đo phần chồng của chiều đi vòng rất dài). Một phiên bản "đo phần chồng với cả nhóm, bỏ lớp chặn" đã thử và bị loại vì số đo này.
- **Kiến trúc/ảnh hưởng:** không đổi schema, API, định dạng lưu. Hành vi Shift-xem-trước 2026-11-06 được thay theo spec mới; các adapter/chữ ký cũ giữ nguyên.
- **Đã kiểm chứng:**
  - 4 cổng: typecheck, lint sạch; **323 test / 34 file** (thêm property test cửa sổ-vs-cả-nhóm 100 truy vấn, dãy 40 mask, mask tự chạm, DISCONNECTED trong cửa sổ); build qua.
  - `canvas-browser-check`: **63/63**, 0 lỗi console (thêm 5 kiểm magnet — dính 3 px, 9 px ngoài tầm, tắt magnet khi kéo và khi chấm P, bật lại chèn đỉnh — và 5 kiểm phím Shift: chèn không hoàn tất, nhấn lại không trùng, nhấp đúp vùng trống không hoàn tất, nhấp đúp điểm tự động hoàn tất 3+3 điểm, undo).
  - Số đo dữ liệu thật (`DC3_01`, 133 mask một nhóm, Node): dựng lần đầu ~345 ms (cũ ~780 ms), rê ~5.4 ms/lần, kéo node + Shift ~62 ms/lần (trước đó treo). Trình duyệt 600 mask 4× CPU: dựng 167 ms, rê 4.6 ms, kéo 2.2 ms.
- **Chưa kiểm chứng:** thao tác tay trên editor thật (đăng nhập + DB), thiết bị thật; số đo dữ liệu thật chạy bằng Node trên file prelabel. Còn mở từ yêu cầu 2026-11-13: render tăng dần cho Paint (`rebuildPolygonTint` vẫn vẽ lại toàn bộ, long task ~114 ms trên 600 mask) và cắt bằng line 2 điểm trong Paint (−).
- **Sự cố trong lúc làm:** dev server webpack cô lập phục vụ bundle cũ sau khi thay cả cây `src` (xóa + copy), làm 5 kiểm trình duyệt fail giả; khởi động lại server sạch thì qua. Ghi bẫy vào AGENT_GUIDE §8.
- **Tài liệu đã cập nhật:** EDITOR_PIPELINE (magnet, Shift, mục 8 cửa sổ cục bộ), AGENT_GUIDE §8, baseline trong ENGINEERING_POLICY và `../CLAUDE.md`.

## 2026-11-13 — Neo + Tự hoàn thiện dùng chung (vẽ và kéo điểm + Shift), Paint thành polygon +/−, bỏ raster trong Paint, gợi ý neo

- **Người dùng xác nhận (hỏi–đáp 2026-11-12):**
  - **Hai khái niệm.** *Neo* (anchor): con trỏ/điểm đang kéo gần biên mask thì nối vào đúng điểm đó. *Tự hoàn thiện*: polygon tự tạo các điểm dọc biên mask đích.
  - **Khi vẽ (P/Paint):** tự hoàn thiện vẫn bằng Shift như rule 2026-11-06.
  - **Select (V), kéo một điểm + Shift:** neo + tự hoàn thiện vào mask đang trỏ; nhả chuột là hoàn tất.
  - **Lõi tự hoàn thiện:** sửa cả 4 lỗi, giữ hướng gộp ảo 2026-11-07.
  - **Paint (icon brush, B):** không tô pixel nữa mà vẽ polygon (chấm điểm như P) để nối (+) vào mask nó chạm/chồng (trùng cạnh, trùng điểm) hoặc trừ (−).
    - Vẫn ở công cụ Paint, không phải chế độ polygon.
    - Chỉ mask nó chạm bị đổi; mask khác không dính.
    - Phím `=`/`-` đổi chế độ ở mọi công cụ, giống B/E.
  - **Bỏ chuyển pixel → polygon trong Paint** (nguyên nhân mask "dính" khi rời Paint). Lưu vẫn như cũ: polygon (COCO) + PNG raster.
  - **Có icon cho chế độ − / =** để biết đang ở chế độ nào.
  - **Gợi ý neo:** hiện điểm của các polygon trong khung nhìn để biết chỗ đưa chuột tới.
- **Kiểm tra lõi tự hoàn thiện (commit `4ec7a7b`):** 4 lỗi, đều được tái hiện bằng test fail trước khi sửa (`mask-anchor.test.ts`).
  1. Ngưỡng "chạm" phụ thuộc zoom (`max(7/scale, 4)`), nên khi thu nhỏ nối qua khe hở tới ~28 px.
  2. Đích không được kiểm tra có nằm trên mask dưới con trỏ.
  3. Chỉ hợp các mask trên chuỗi, nên seam với mask ngoài chuỗi có thể bị đi.
  4. Không có cache.

  Tài liệu còn mô tả `freeBoundaryRoutes` dù hàm đã bị xóa.
- **Thay đổi:**
  - `src/lib/geometry-primitives.ts` (mới): primitive chuyển nguyên văn từ `polygon-geometry.ts` để các module mới dùng chung mà không import vòng; `polygon-geometry` re-export tên cũ.
    - `ringSelfIntersects` dùng lưới cho ring > 64 đỉnh (cùng kết quả, có test so 120 ring ngẫu nhiên).
    - `restoreSourceVertices` gắn lại id và đỉnh gốc thẳng hàng cho kết quả clipping.
  - `src/lib/mask-anchor.ts` (mới):
    - Neo: `findAnchorTarget`/`applyAnchor`, xét cả biên lỗ.
    - Tự hoàn thiện: `findCompletionRoute`, gồm nhóm liên thông 2.5 px cố định, vòng hợp cả nhóm, vòng chứa điểm xuất phát, đích trên mask dưới con trỏ, chọn chiều, cache theo mảng polygon.
    - `findAutoAnchorPath`/`findMultiPolygonAutofillPath` thành adapter giữ chữ ký; thêm `explainAutoAnchorPath` để báo lý do thất bại.
  - `src/lib/node-anchor.ts` (mới): `planNodeAnchorDrag`.
  - `src/lib/polygon-paint.ts` (mới): `applyPolygonPaint`.
  - `editor-canvas.tsx`:
    - P và Paint dùng chung bản nháp (`isDraftTool`); thêm `commitPaintDraft`; nháp (−) màu đỏ.
    - Nhấp gần biên và đích của Shift đều dùng `findAnchorTarget`/`applyAnchor`.
    - Kéo node + Shift qua `updateNodeDrag`, dùng chung cho pointermove và nhấn/nhả Shift.
    - Gợi ý neo trên lớp `vectors` (`addGridDots`, dùng chung với handle).
    - Xóa toàn bộ phần tô pixel: lớp nét/vòng cọ, `commitBrushStroke`, history kiểu `brush`, vector hóa nền, mask bảo vệ pixel khóa, `INIT_POLYGONS`/`PUT_PATCH`.
  - `brush-worker.ts`: chỉ còn `INIT_MASK` + `VECTORIZE`.
  - `editor-workspace.tsx` + `paint-mode-icon.tsx` (mới):
    - Thanh ＋ Nối / − Trừ có icon và phím.
    - Nút Paint đổi icon theo chế độ.
    - Phím `=`/`+`/B, `-`/E; bỏ cỡ nét và `[`/`]`; localStorage `brush-mode` `'erase'` đọc thành `'subtract'`.
    - Gợi ý panel và bảng phím tắt mới.
    - `selectTool('brush')` gọi `beginPolygonEdit`.
  - `globals.css`: bỏ CSS lớp brush và cỡ nét.
- **Quyết định của agent (rule không nêu):**
  - Giữ tool id `brush` và tên `findAutoAnchorPath` để không hỏng localStorage, test, CSS.
  - Neo xét cả biên lỗ.
  - Thứ tự chọn chiều: không chồng mask → chồng ít hơn → không tự cắt → gần bản nháp → ngắn hơn.
  - Paint (+) chỉ chạm một điểm: mảnh mới là polygon riêng cùng nhãn.
  - Paint áp dụng xong ở lại Paint.
  - Kéo nhiều node thì Shift không có tác dụng.
  - Hai lần tối ưu O(n²) → lưới (`ringSelfIntersects`, `restoreSourceVertices`), vì Paint (−) trên mask raster lớn (`?spiky=1`) từng treo 41 s.
- **Kiến trúc/ảnh hưởng:**
  - Không đổi schema, `types/index.ts`, API, định dạng lưu/export.
  - Dữ liệu cũ có `BRUSH_*` vẫn đọc và chuyển một lần như trước.
  - Mask chỉ có raster (ảnh không prelabel, "Khôi phục mask ban đầu") vẫn chuyển một lần khi vào công cụ polygon/Paint.
  - Sơ đồ module: [ARCHITECTURE.md](ARCHITECTURE.md) (yêu cầu 16, 17, bảng file).
- **Test đổi theo hành vi đã xác nhận:**
  - Trong `canvas-browser-check`, bỏ 3 kiểm tra brush: "brush stroke through center vectorizes on Select (… r3 merged → 6)", "undo after brush restores 6 polygons", "many: strokes merge polygons after vectorize". Hai trong số đó khẳng định đúng hành vi mask "dính" mà người dùng yêu cầu bỏ.
  - Thay bằng 13 kiểm tra: Paint +/− (icon, trùng cạnh, mask khác giữ id và số node, nháp đỏ, đổi chế độ giữ nháp, lỗ, cắt đôi, undo), kéo + Shift (neo + tự hoàn thiện, undo, không Shift), gợi ý neo, 600 mask không bị gộp.
  - Mọi test cũ của tự hoàn thiện/autofill trong `polygon-geometry.test.ts` qua nguyên, không sửa test nào.
- **Đã kiểm chứng:**
  - `npm run typecheck` và `npm run lint` sạch.
  - `npm test`: **317 test / 34 file** (từ 280 / 30).
  - `npm run build` qua.
  - `node scripts/canvas-browser-check.mjs`: **55/55** trên dev server cô lập (DB/Blob giả), 0 lỗi console.
  - Số đo (4× CPU):
    - lõi tự hoàn thiện trên 600 mask: dựng lần đầu 188–284 ms, rê 2.9–6.7 ms, kéo 1.7–2.7 ms;
    - Paint → Select: 0 long task (bản brush cũ 223–308 ms);
    - Paint (−) trên mask raster lớn: long task ~1.4–1.6 s.
- **Chưa kiểm chứng:**
  - Thao tác tay trên editor thật (cần đăng nhập + DB), ảnh/mask thật, thiết bị thật, Safari/Firefox.
  - Phím `=`/`-`/B/E nằm trong workspace nên không chạy được trên trang giả.
  - Chưa commit/deploy.
- **Sự cố trong lúc làm:** một script cắt dòng khớp nhầm chú thích đầu tiên và xóa ~2.860 dòng của `editor-canvas.tsx`. File được khôi phục từ `HEAD` (lúc bắt đầu task file không có thay đổi chưa commit) rồi áp lại từng sửa đổi bằng Edit. Đã ghi bẫy này vào AGENT_GUIDE §8.
- **Tài liệu đã cập nhật:**
  - EDITOR_PIPELINE: Neo và Tự hoàn thiện, Kéo điểm + Shift, Gợi ý neo, Hợp đồng Paint, pipeline bước 3–4, lớp phủ, Select.
  - EDITOR_RENDERING: §3, §4.2, §4.5–4.9, §5b, §6–8.
  - ARCHITECTURE: yêu cầu 16–17, bảng file, mục 5.
  - AGENT_GUIDE: impact map, bẫy §8.
  - Baseline trong ENGINEERING_POLICY và `../CLAUDE.md`.

---

## 2026-11-07 — Cùng tài khoản sửa được ở mọi phiên; xung đột lưu hiện hai bản (ảnh + mask) để chọn

- **Bối cảnh (người dùng báo):** editor02 sửa ở localhost rồi mở Vercel cùng Chrome profile vẫn chỉ xem. `/api/health` cho thấy localhost (`.env.local`) và Vercel trùng `fingerprints.database` và `blobStore`, nên bản lưu ở localhost đã vào DB production. Nguyên nhân chỉ xem: token khóa nằm trong `sessionStorage` theo origin, tab localhost còn mở vẫn gửi heartbeat giữ khóa, và server từ chối phiên khác của cùng tài khoản khi thiếu token.
- **Người dùng xác nhận:** “AI CÙNG TÀI KHOẢN ĐỀU CÓ THỂ CHỈNH SỬA (NẾU LÚC LƯU CÓ VERSION TỒN TẠI KHÁC NHAU SHOW 2 VERSION ĐÓ CHO HỌ CHỌN (SHOW HÌNH VÀ MASK)”. Đây là đổi mô hình khóa cũ (“một phiên khác không được thay live lock, kể cả cùng tài khoản”).
- **Thay đổi:**
  - `lock-service.acquireLock`: phiên khác của cùng tài khoản nhận khóa mới. Session cũ đóng với `TAKEN_OVER`, kết quả có `takenOver`; tài khoản khác vẫn `FILE_LOCKED`.
  - `annotation-service.saveDraft` và route `annotation`: thêm tùy chọn `newVersion`, buộc tạo version riêng.
  - Route `editor`: trả thêm `lockedBySelf`.
  - `editor-workspace`:
    - hộp xung đột đặt hai bản cạnh nhau (component mới `version-compare.tsx`, hàm `lib/polygon-svg.ts`), với hai lựa chọn “Dùng bản máy chủ” và “Giữ bản của tôi và lưu”;
    - mất khóa mà không có thay đổi chưa gửi thì chuyển sang chỉ xem, có nút “Sửa tại đây”;
    - hiện thông báo khi vừa nhận khóa từ phiên khác.
  - Dashboard và sidebar: file do chính mình mở ở phiên khác hiện “Sửa tại đây” / “Bạn đang mở ở phiên khác” thay vì “Chỉ xem”.
- **Kiến trúc/ảnh hưởng:** không đổi schema. Type thêm 3 trường tùy chọn (`LockAcquireResponse.takenOver`, `EditorBootstrap.lockedBySelf`, `SaveDraftRequest.newVersion`). Lưu thường vẫn gộp “Bản lưu” liên tiếp của cùng người như trước. Tài khoản khác, phân công nhóm, Done, version ADMIN, import (409 khi đang có khóa) và Drive không đổi.
- **Test đổi theo hành vi đã xác nhận:** trong `lock-service.test.ts`, test “denies … another session of the same account” đổi thành “denies another account”. Thêm test nhận khóa cùng tài khoản: phiên cũ nhận `LOCK_LOST` ở heartbeat, lưu và Done; session `TAKEN_OVER`. Thêm test “giữ bản của tôi”: bản của phiên kia còn trong lịch sử version. Thêm `polygon-svg.test.ts`.
- **Đã kiểm chứng:** `npm run typecheck`, `npm run lint` sạch; `npm test` 276 test / 30 file; `npm run build` qua.
- **Chưa kiểm chứng:**
  - Chưa thao tác thật trên trình duyệt: hộp chọn hai bản, nút “Sửa tại đây”, hai tab cùng tài khoản. Canvas editor không đổi nên không chạy `canvas-browser-check`.
  - Chưa deploy, nên Vercel production vẫn chạy mô hình khóa cũ.
  - Chưa đọc DB production để xác minh vì sao ADMIN không thấy trạng thái đổi: truy vấn chỉ đọc bị chặn, chờ người dùng cho phép.
- **Tài liệu đã cập nhật:** ARCHITECTURE (yêu cầu đã chốt #8, bảng API, Khóa và conflict, Việc còn lại), EDITOR_PIPELINE, AGENT_GUIDE, ENGINEERING_POLICY (baseline), `../CLAUDE.md` (baseline).

## 2026-11-07 — Auto-fill theo Connected Components Envelope & Outermost Boundary, bảo toàn diện tích và cấu trúc Ring

- **Người dùng xác nhận (2026-11-07):**
  1. Thay đổi logic auto-fill: Dựa trên các mask có sẵn, gộp (merge) lại thành mask chung để chỉ có **1 biên bao quanh tổng quát (outermost boundary)**. Sau đó auto-fill bám tới phần biên ngoài cùng của mask chung đó.
  2. Gộp theo logic **thành phần liên thông đồ thị (Connected Components)**: Nếu kề nhau (touching / overlapping) thì merge; nếu tách rời nhau (disconnected) thì tuyệt đối **không được merge** (không bắc cầu qua khoảng trống).
  3. **Bảo toàn tính vẹn toàn của mask**: Quá trình merge chỉ là hình học ảo in-memory để trích xuất biên ngoài; không được merge auto-fill content của mask vào nhau trong state/canvas; các mask gốc giữ nguyên ID, label và đỉnh.
  4. **Bảo toàn diện tích tuyệt đối**: Diện tích trước và sau khi merge phải bằng nhau ($S_{\text{merged}} = S(A \cup B) = S_A + S_B - S_{A \cap B}$). Không thêm bất kỳ diện tích thừa nào (zero area expansion), không tạo dải nối (bridge).
  5. **Bảo tồn lỗ hổng cấu trúc Ring**: Trong trường hợp các mask tạo thành hình Ring (có khoảng trống ở giữa), sau khi merge phải đảm bảo **không auto-fill nội dung bên trong của mask** (giữ nguyên toàn bộ `holeRings`, không xóa lỗ hổng, diện tích lỗ hổng không bị gộp vào mask, và đường bám biên chỉ chạy trên `outerRing`).
- **Thay đổi kỹ thuật:**
  - `src/lib/polygon-geometry.ts`:
    - Thêm `exactUnionPolygons(polygons, gapTolerance)`: Hợp boolean chính xác qua `polygonClipping.union`. Tự động khép khoảng hở subpixel $\le 2\text{px}$ mà không làm phình diện tích, giữ nguyên mảng các `holeRings`.
    - Thêm `getCollectiveBoundaryEnvelope(polygons)`: Trích xuất `outerRing` làm đường bao tổng quát duy nhất, loại bỏ hoàn toàn các seam nội bộ (internal seams) giữa các mask kề nhau.
    - Thêm `enrichPathWithOriginalNodes(pathPoints, sourcePolygons, tolerance)`: Bổ sung các đỉnh gốc của các mask thành phần nằm trên các cạnh của outer boundary để khớp từng khúc uốn lượn ban đầu.
    - Thêm `findTouchingChain(allPolygons, startId, endId, tolerance, draftNodes)`: Tìm chuỗi mask tiếp xúc liên thông qua BFS/Dijkstra, ưu tiên gần draft, loại trừ các mask trung gian mà phần ruột của bản nháp (`draftNodes.slice(1, -1)`) đã đi qua.
    - Thêm `draftProximityToPolygon(polygon, draftNodes)` & cải tiến `findBestSnapTarget(...)`: Chọn mask đích chính xác dựa trên độ gần với phần thân bản nháp khi điểm rơi trên ngã ba/ranh giới chung.
    - Tái cấu trúc `findMultiPolygonAutofillPath` và `findAutoAnchorPath` sang sử dụng Collective Boundary Envelope.
    - Dọn dẹp toàn bộ code dư thừa từ thuật toán đồ thị cũ (0 warnings ESLint).
  - `src/lib/polygon-geometry.test.ts`:
    - Thêm 4 test cases kiểm thử tự động chuyên sâu:
      1. `strictly preserves total area with 0 area expansion when merging touching masks` ($S_{\text{merged}} = 5000 = 2500 + 2500$).
      2. `strictly preserves inner hole in a ring of masks without filling it and does not autofill interior void` (4 mask tạo khung $100\times 100$ có lỗ rỗng $40\times 40$, $S = 8400$, lỗ rỗng giữ nguyên và autofill bám biên ngoài tại $y=0$).
      3. `strictly separates disconnected masks and never merges across empty space` (2 mask cách nhau 100px không bị merge qua khoảng trống).
      4. `dissolves all internal seams between touching masks so boundary envelope has only 1 outer contour` (Seam nội bộ tại $x=50, 100$ biến mất hoàn toàn).
- **Đã kiểm chứng:**
  - `npx eslint src/lib/polygon-geometry.ts`: Clean (0 errors, 0 warnings).
  - `npx vitest run src/lib/polygon-geometry.test.ts`: 93/93 unit tests pass (100%).
- **Tài liệu đã cập nhật:** `CHANGELOG.md`, `EDITOR_PIPELINE.md`.

---

## 2026-11-06 — Auto anchor theo rule đã chốt; màu theo label là chế độ duy nhất

- **Người dùng xác nhận (hỏi–đáp 2026-11-06):** nhấp chuột trái thường chỉ chấm điểm; giữ Shift + trỏ vào *bên trong* mask kế bên để xem trước; Shift + chuột trái chèn các điểm auto bám biên, đường chạy **từ điểm vừa chấm** tới điểm biên gần con trỏ, chỉ trên phần biên tự do (ví dụ A→B→C→D→A, C→D dính mask khác thì chỉ đi D→A→B), loang qua nhiều mask; không tự hoàn tất, không chuyển V; hoàn tất bằng nhấp đúp lên một điểm, Enter hoặc nút (bỏ hoàn tất bằng nhấp đơn điểm đầu và nhấp đúp chỗ trống); ngưỡng dính giữ ≤ 2.5 px ảnh. Lớp phủ: màu theo label là mặc định và duy nhất, bỏ ô bật/tắt.
- **Quyết định của agent (rule không nêu):** khi có hai chiều đi quanh biên tới cùng đích, chọn đường ngắn nhất (khép về điểm đầu thì ưu tiên chiều không bao mask); Shift + chuột trái khi chưa có điểm nào thì chấm điểm đầu như nhấp thường; không có đường hợp lệ thì không chèn gì và báo lý do; mỗi điểm auto là một bước Ctrl+Z.
- **Thay đổi:** `polygon-geometry.ts` — tách lõi Dijkstra thành `freeBoundaryRoutes` (dùng chung), thêm `findAutoAnchorPath`/`autoAnchorTarget`/`AutoAnchorResult`, đồ thị có thêm `polygonSegmentStart`; `findMultiPolygonAutofillPath` giữ hành vi cũ (test cũ qua nguyên). `editor-canvas.tsx` — Shift + chuột trái chèn đường từ điểm vừa chấm; nhấp lên điểm đã chấm không chấm thêm; nhấp đúp chỉ hoàn tất khi trúng điểm có từ trước; bỏ `autoClosedDraftRef`, `lastCompletionRef`, `lastPolygonDownRef` và nhánh nhấp điểm đầu; bỏ prop `colorByLabel`. `editor-workspace.tsx` — bỏ ô “Màu theo label”, cập nhật gợi ý. Trang/kịch bản `canvas-browser-check` cập nhật theo hợp đồng mới.
- **Test đổi theo hành vi đã xác nhận:** “double-click completes with 4 nodes (no duplicate)” thành ba kiểm tra (nhấp đúp chỗ trống chỉ chấm một điểm; nhấp đơn điểm đầu không hoàn tất; nhấp đúp lên điểm có sẵn hoàn tất 4 đỉnh); các kiểm tra cảnh `?seams=1` viết lại theo rule mới; “single colour by default” thay bằng “label colours by default”.
- **Đã kiểm chứng:** `npm run typecheck`, `npm run lint` sạch; `npm test` 271 test / 29 file (+6 `findAutoAnchorPath`); `npm run build` qua; `canvas-browser-check` 45/45 trên dev server cô lập; ảnh chụp xem trước Shift (đường xanh tC → tB → tA từ điểm vừa chấm) và bản nháp vẫn mở sau Shift + click.
- **Chưa kiểm chứng:** editor thật (cần đăng nhập + DB), ảnh/mask thật, thiết bị thật. Thay đổi vẫn chỉ ở nhánh local `dev/debug_anchor`, chưa commit/deploy (production trên `master` vẫn là bản cũ).
- **Tài liệu đã cập nhật:** `EDITOR_PIPELINE.md` (hợp đồng P, mục Auto anchor, Lớp phủ), `ARCHITECTURE.md` (yêu cầu 13, 14), `AGENT_GUIDE.md`, baseline `ENGINEERING_POLICY.md`/`CLAUDE.md`.

## 2026-11-05 — Thông báo trong sidebar phải, magnet trong Select, Ctrl+Shift cuộn, bật lại thanh cuộn

- **Người dùng xác nhận:** chuyển toast vào sidebar phải thay cho đoạn gợi ý Ctrl+Z/Di chuột lên điểm; magnet trong chế độ V (dính vào điểm gần đó) với nút bật/tắt icon nam châm dưới nút lớp phủ; thêm Ctrl+Shift để cuộn; bật lại thanh cuộn.
- **Thay đổi:** `editor-workspace.tsx` — ô `.panel-message` (thông báo + nút ×, mặc định gợi ý theo công cụ), toast nổi chỉ khi sidebar không hiện; nút magnet (`select-magnet`, mặc định bật); icon `magnet`; mẹo sử dụng thêm phím cuộn. `editor-canvas.tsx` — prop `magnet`, hút node đang nắm vào đỉnh gần nhất của mask khác (≤ 10 px màn hình) + vòng chỉ báo trên lớp draft; Ctrl+Shift+wheel cuộn dọc; thanh cuộn tự vẽ (kéo thumb, bấm rãnh) theo `viewRef`. `polygon-geometry.ts` — `nearestMagnetVertex`. CSS tương ứng.
- **Kiến trúc/ảnh hưởng:** không đổi dữ liệu, lưu/khóa/export, `PolygonDraft`. Thanh cuộn không dùng cuộn gốc để giữ kiến trúc lớp canvas cỡ màn hình. Magnet chỉ ở Select khi kéo node (không áp dụng công cụ A, kéo cả polygon).
- **Quyết định của agent:** magnet mặc định bật; ô thông báo hiện gợi ý ngắn khi chưa có thông báo; giữ toast nổi khi sidebar phải bị ẩn/thu gọn hoặc ở bước khác; Ctrl (không Shift) vẫn zoom vì pinch touchpad.
- **Đã kiểm chứng:** typecheck/lint sạch; `npm test` 265 test / 29 file (+4 `nearestMagnetVertex`); build qua; `canvas-browser-check` 43/43 (+6: magnet dính đúng (300,320), tắt magnet không dính, thanh cuộn ẩn sau Fit/hiện khi zoom, Ctrl+Shift+wheel cuộn dọc không zoom, kéo thumb ngang dịch view). Ảnh chụp vòng chỉ báo magnet và thanh cuộn.
- **Chưa kiểm chứng:** ô thông báo và nút magnet trong editor thật (cần đăng nhập + DB); touchpad thật; Safari/Firefox.
- **Ghi chú vận hành:** tắt dev server giữa lúc ghi có thể để lại `.next/dev/types/validator.ts` hỏng làm `typecheck` lỗi; xóa `.next/dev` (file sinh tự động) rồi chạy lại. Một lần `lock-service.test.ts` lỗi khi máy tải nặng, chạy lại riêng và toàn bộ đều qua.
- **Tài liệu đã cập nhật:** `EDITOR_PIPELINE.md`, `EDITOR_RENDERING.md`, `ARCHITECTURE.md` (yêu cầu 15), baseline `ENGINEERING_POLICY.md`/`CLAUDE.md`.

## 2026-11-05 — Shift + chuột trái chỉ nối biên, nhấp đúp mới hoàn tất

- **Người dùng xác nhận (sửa lại hành vi cùng ngày):** Shift + chuột trái thì polygon đang vẽ được nối đường biên tự động vào mask đang có nhưng không kết thúc; chỉ nhấp đúp mới kết thúc.
- **Thay đổi:** `editor-canvas.tsx` — Shift + chuột trái chèn anchor + các đỉnh của đường tự nối vào `PolygonDraft` (mỗi đỉnh một bước undo, giữ hợp đồng Ctrl+Z từng điểm), không gọi hoàn tất. Bản nháp vừa khép theo biên vẽ như đã khép (không có cạnh tới con trỏ). Nhấp đúp sau đó bỏ đỉnh tại vị trí nhấp; lần nhấp thứ hai của nhấp đúp ngay sau khi hoàn tất (< 500 ms, < 8 px) bị bỏ qua. `commitDraft`/`completePolygon` bỏ nhánh tự nối lúc hoàn tất (không còn dùng). Gợi ý trong `editor-workspace.tsx` cập nhật.
- **Kiến trúc/ảnh hưởng:** chỉ `editor-canvas.tsx` (pointer down/double-click/draft preview) và chuỗi gợi ý; `PolygonDraft`, thuật toán `findMultiPolygonAutofillPath`, lưu/khóa/export không đổi.
- **Đã kiểm chứng:** typecheck/lint sạch; `npm test` 261 test / 29 file; build qua; `canvas-browser-check` 37/37 (kiểm tra Shift + click giờ tách thành “nối vào bản nháp, chưa kết thúc” và “nhấp đúp mới hoàn tất, polygon w1 đúng 8 đỉnh”). Thử thêm bằng script tạm: nhấp đúp lên điểm đầu sau Shift + click → 7 mask, w1:8, không còn bản nháp thừa; ảnh chụp bản nháp đã khép theo biên.
- **Chưa kiểm chứng:** editor thật, ảnh thật.
- **Tài liệu đã cập nhật:** `EDITOR_PIPELINE.md`, `ARCHITECTURE.md` (yêu cầu 13), baseline `ENGINEERING_POLICY.md`/`CLAUDE.md`.

## 2026-11-05 — Lớp phủ màu theo label; độ mờ áp dụng cả đường biên

- **Nhánh:** `dev/debug_anchor` (cùng đợt với sửa tự nối biên bên dưới). Chưa commit.
- **Thay đổi:** thêm `src/lib/label-colors.ts` (màu theo chuỗi label: cùng label cùng màu, golden-angle theo số, r*/w* khác hue gốc và độ sáng, bỏ dải xanh lá). `EditorCanvas` nhận prop tùy chọn `colorByLabel` (mặc định `false`): tô mask và viền theo label. Viền vẽ với `globalAlpha = maskOpacity` (node/tag giữ alpha 1); đổi độ mờ/chế độ màu chỉ vẽ lại lớp mask/vector. Workspace: thẻ tùy chọn dưới nút Lớp phủ (checkbox Màu theo label, thanh Độ mờ dùng chung state với thanh ở panel phải), lưu localStorage; khi dùng brush cả nhóm nằm dưới thanh brush; màn hình ≤ 760 px thành một hàng.
- **Kiến trúc/ảnh hưởng:** `editor-canvas.tsx` (render mask/vector, effect hiển thị), `editor-workspace.tsx` (UI lớp phủ), `globals.css`, trang `/canvas-browser-check` (cảnh `?labels=1`, nút điều khiển lớp phủ). Không đổi dữ liệu, type dùng chung, lưu/khóa/export; prop mới là tùy chọn nên chỗ dùng khác giữ hành vi cũ.
- **Người dùng xác nhận:** lớp phủ cho phép mask khác màu theo label, hai mask tách biệt cùng label (r1) cùng màu; thêm thanh kéo độ mờ áp dụng cả đường biên (biên đậm nhạt theo, giữ nguyên là sai).
- **Quyết định của agent (chưa được người dùng duyệt riêng):** màu theo label mặc định tắt; viền dùng đúng độ mờ của thanh (ở mặc định 50% viền nhạt hơn trước); node và tag label luôn rõ; giữ thanh độ mờ cũ ở panel phải; nhóm lớp phủ dời xuống dưới thanh brush khi dùng brush.
- **Đã kiểm chứng:** `npm run typecheck` sạch; `npm run lint` sạch; `npm test` 261 test / 29 file qua (+5 test `label-colors.test.ts`); `npm run build` qua; `canvas-browser-check` 36/36 trên dev server cô lập (+3: một màu mặc định; hai mask r1 tách rời cùng màu, w1 khác; viền ở 20% nhạt hơn hẳn 100%), chạy hai lần. Ảnh chụp trang tĩnh dựng từ CSS thật: thẻ không đè thanh brush ở vùng canvas 700 px và màn hình 375 px.
- **Chưa kiểm chứng:** thẻ lớp phủ trong editor thật, ảnh khổ qua thật, Safari/Firefox.
- **Tài liệu đã cập nhật:** `EDITOR_PIPELINE.md`, `EDITOR_RENDERING.md` §3, `ARCHITECTURE.md` (yêu cầu 14, việc còn lại §7), `AGENT_GUIDE.md`, baseline trong `ENGINEERING_POLICY.md` và `CLAUDE.md`.

## 2026-11-05 — Sửa tự nối biên (auto anchor): chỉ nối theo biên tự do, không gộp mask; Shift để nối

- **Nhánh:** `dev/debug_anchor`, tạo từ `master` sau khi fast-forward local `master` lên `origin/master` (`02d5c16`). Chưa commit.
- **Lỗi:** bắt đầu polygon từ anchor trên mask lân cận thì đường tự nối gộp các mask riêng biệt xung quanh thành một khối (`mergePolygonsIntoSingle` lấp cả vùng trống bị bao quanh) rồi đi vòng ngoài khối; nhấp điểm thứ hai lên mask bất kỳ thì polygon tự kết thúc; hoàn tất polygon còn tự nối biên ngầm.
- **Thay đổi:** `findMultiPolygonAutofillPath` viết lại thành tìm đường ngắn nhất trên đồ thị biên tự do (cạnh chưa có mask khác nối, chưa bị bản nháp nối), mỗi cạnh có chiều giữ mask ở ngoài polygon mới, bỏ đường vòng xa bản nháp. Canvas: nhấp thường lên mask chỉ chấm anchor; Shift + trỏ để xem trước, Shift + chuột trái để hoàn tất theo đường đó; nhấn/nhả Shift cập nhật xem trước; hoàn tất thường khép bằng đoạn thẳng; chỉ chèn đỉnh điểm đầu/cuối vào mask mà điểm thật sự nằm trên biên. Thêm gợi ý thao tác trong `editor-workspace.tsx` (chỉ chuỗi hiển thị).
- **Kiến trúc/ảnh hưởng:** `polygon-geometry.ts` (chỉ canvas gọi hàm này; chữ ký và kiểu trả về giữ nguyên), `editor-canvas.tsx` (pointer down/move polygon, `commitDraft`, `completePolygon(options)`, listener phím Shift), trang `/canvas-browser-check` thêm cảnh `?seams=1`. Không đổi schema, type dùng chung, lưu, khóa, export hay dữ liệu đã lưu; undo từng điểm khi vẽ polygon giữ nguyên.
- **Người dùng xác nhận:** chỉ nối theo biên, không gộp mask; nhấp lên mask khác khi đang vẽ là chấm anchor chứ không phải điểm kết thúc, polygon hoàn tất khi nhấp đúp; Shift + trỏ anchor để xem trước; không đi phần biên đã có mask khác nối; kết thúc bằng Shift + chuột trái.
- **Test đổi theo hành vi đã xác nhận:** test “preserves shared boundary … along seam of touching polygons” (đi dọc đường nối giữa hai mask) đổi thành “does not follow a seam that two existing masks already share”, kỳ vọng `null`.
- **Đã kiểm chứng:** `npm run typecheck` sạch; `npm run lint` sạch; `npm test` 256 test / 28 file qua (thêm 6 test mới, trước đó 250); `npm run build` qua; `node scripts/canvas-browser-check.mjs http://localhost:3217` trên dev server cô lập 33/33 (thêm 4 kiểm tra cảnh `?seams=1`), ảnh chụp xác nhận xem trước khi giữ Shift đi dọc biên dưới các mask phía trên, các mask đó vẫn riêng biệt.
- **Chưa kiểm chứng:** ảnh/mask thật, thiết bị thật, mask vector hóa có khe hở > 2.5 px, mask có lỗ; xem ARCHITECTURE “Việc còn lại” §7.
- **Tài liệu đã cập nhật:** `EDITOR_PIPELINE.md`, `ARCHITECTURE.md` (yêu cầu 13, việc còn lại §7), `AGENT_GUIDE.md` (bản đồ ảnh hưởng), `ENGINEERING_POLICY.md` và `CLAUDE.md` gốc (baseline).

## 2026-11-01 — Xác định sai root Cloudflare và khớp tên Worker Containers

- **Người dùng xác nhận:** root Cloudflare hiện là `/annotation-tool`; yêu cầu sửa deploy, giữ dữ liệu label03.
- **Nguyên nhân:** Wrangler tự migrate OpenNext tại thư mục ứng dụng, sinh self-reference `annotation-tool` trong khi Worker đích là `khoqua`; log build xác nhận lỗi 10143.
- **Sửa:** `cloudflare/wrangler.jsonc` dùng tên `khoqua`; tài liệu ghi root Containers `/cloudflare`, build `npm ci`, deploy `npx wrangler deploy`. Không thêm OpenNext, nâng Next, đổi schema, dữ liệu hoặc secrets.
- **Đã kiểm chứng:** app typecheck/lint/build qua, 248 test / 28 file qua; Cloudflare typecheck và `wrangler deploy --dry-run --containers-rollout=none` qua, nhận container `khoqua-appcontainer` và không có self-reference OpenNext.
- **Chưa kiểm chứng/điểm chặn:** dashboard hiện Workers Free, chưa có runtime secrets; chưa build Docker image hoặc publish Cloudflare. Giữ nguyên tab có secret người dùng nhập chưa lưu; cần người dùng tự nâng gói nếu muốn chạy Containers.
- **Tài liệu:** README gốc/app, `docs/vercel-cicd.md`, `ARCHITECTURE.md`, `CLOUDFLARE_DEPLOY.md`; bổ sung chú thích runtime secrets trong `.env.example` cục bộ (file này đang bị gitignore).

## 2026-11-01 — Sửa CI deploy trùng và ghi nhận kiểm tra production

- **Lỗi đã xác định:** Vercel Git đã deploy thành công, nhưng GitHub job CLI gọi `vercel pull --token=` vì repository không có Vercel secrets, khiến workflow báo đỏ.
- **Sửa:** giữ test/lint/typecheck/build trên GitHub, để Vercel Git integration hiện có quản lý preview/production; bỏ hai job CLI deploy trùng. Không đổi mã ứng dụng, biến môi trường hay dữ liệu.
- **Đã kiểm chứng:** deployment `6312539` READY; kiểm checksum trước/sau ban đầu không mất/đổi 16 annotation, 106 version, 128 ảnh, 11 nhóm, 2 phân công, 1.002 Blob. Kiểm trình duyệt production admin/label03 sau đó 12/12, không gửi request ghi.
- **Thay đổi bên ngoài trong lúc kiểm tra:** nhóm 8582 được giao lại cho editor01 lúc 20:20:35 (UTC+7); giữ phân công mới, không khôi phục bản cũ. Label03 còn nhóm 8964, dữ liệu label trước đó vẫn nằm trong DB.
- **Cloudflare:** log Worker khoqua có self-reference sai tên annotation-tool; đã ghi cách sửa đúng trong CLOUDFLARE_DEPLOY.md. Cấu hình OpenNext gây lỗi không có trong checkout này; đang chờ Root directory/build/deploy command để xác định file thực tế, API cục bộ trả 401 nên chưa sửa hoặc deploy Cloudflare.

## 2026-11-01 — Phát hành lại v2 từ master đã gộp, bảo toàn dữ liệu

- **Người dùng xác nhận:** push master và deploy lại Vercel, giữ dữ liệu label/phân công trước đó.
- **Thay đổi:** khôi phục nguyên 2.960 file dataset nguồn `drive/SAM3_BitterMelon_V7/` từ remote; thư mục này bị bỏ khỏi Git trong commit local `b6fa83d`. Giữ code admin/phân công và editor đã gộp ở `db2e63c`; không đổi mã ứng dụng trong bước phát hành.
- **Bảo toàn dữ liệu:** trước khi push, sao lưu toàn bộ database bằng snapshot chỉ đọc nhất quán, giải nén kiểm SHA-256 và ghi danh mục Blob ngoài repo. Sau deploy đối chiếu mọi annotation/version, file/nhóm/phân công và đối tượng Blob; kiểm UI admin và tài khoản label03 bằng thao tác đọc.
- **Kiểm chứng code:** dùng lại kết quả của đúng mã ứng dụng đã kiểm tra ở mục bên dưới (248 test, typecheck/lint/build, 29 canvas và 12 dashboard). Không chạy seed, import, reset, sync Drive hoặc migration dữ liệu.
- **Chi tiết/báo cáo phát hành:** [MERGE_RECOVERY_20261101.md](MERGE_RECOVERY_20261101.md); bản sao và báo cáo sau deploy nằm trong thư mục `server-backup-20261101-before-v2-redeploy/` ngoài repository.

## 2026-11-01 — Khôi phục admin/phân công v2 và gộp master mới

- **Người dùng yêu cầu:** gộp master local với remote; giữ mọi bản label đã lưu và phân công của `label03`.
- **Thay đổi:** giữ bốn commit local cùng tính năng v2 chưa commit, ghép công cụ editor và hỗ trợ prelabel từ remote. Không reset, nhập lại dữ liệu hoặc deploy production.
- **Đã kiểm chứng dữ liệu:** production có 128 ảnh cùng các phân công cũ; checksum của năm annotation hiện tại do `label03` sửa khớp API editor đang deploy. API nhóm đang deploy trả 404 (code cũ).
- **Đã kiểm chứng code:** 248 test / 28 file; typecheck, lint và build cô lập; 29 kiểm tra canvas, 12 kiểm tra dashboard bằng dữ liệu giả. Chưa hoàn tất profile hover/autofill trên cảnh polygon dày.
- **Chi tiết và bản sao:** [MERGE_RECOVERY_20261101.md](MERGE_RECOVERY_20261101.md).


## 2026-10-30 — Mở prelabel schema 1.0 và 1.1 trên Vercel

- **Người dùng xác nhận:** sửa lỗi 500 khi mở ảnh khác do prelabel khác schema; tạm bỏ qua Cloudflare; không sửa database.
- **Thay đổi:** bộ đọc hỗ trợ schema 1.0/1.1 và nhãn legacy/instance, giữ nguyên dữ liệu nguồn; API editor trả `422 INVALID_ANNOTATION` cho prelabel hỏng thay vì lỗi 500 không có thông báo.
- **Ảnh hưởng:** chỉ parser prelabel và đường tải prelabel trong API editor; không thay database, storage backend, auth, lock, lưu annotation hay renderer.
- **Đã kiểm chứng:** test mới tái hiện lỗi trên code cũ; 25 test parser/API qua sau sửa. `npm run typecheck`, `npm test` (76 test / 7 file), `npm run lint`, `npm run build` đều qua. Đọc 3 prelabel thật (`8769_02`, `8769_03`, `8582_01`) bằng kết nối Postgres `read only` và Blob GET: bộ đọc mới qua, label/toạ độ/metadata giữ nguyên.
- **Chưa kiểm chứng:** thao tác vẽ/lưu/xin khoá trên production; không thực hiện để tránh thay dữ liệu thật.
- **Chi tiết:** [PRELABEL_COMPATIBILITY.md](PRELABEL_COMPATIBILITY.md).


## 2026-10-25 — Crop nền đen 117 ảnh surface, deploy Vercel, kiểm tra đăng nhập production

- **Thay đổi:**
  - `build-surface-dataset.mjs`: `--crop pipeline` (mặc định) cắt nền đen theo `crop_bbox_xyxy` của notebook, không scale, bằng `jpegtran` không nén lại; polygon/prediction dịch đúng số pixel nguyên. `import-surface-dataset.mjs`: thêm `--replace` (đổi asset của ảnh chưa ai đụng, kiểm lại trong transaction).
  - **Dữ liệu production:** 117 ảnh surface dùng bản crop (Blob `datasets/surface-20261024T233503-6d65f3139d8f-crop/`); Blob bản chưa crop giữ lại, không còn tham chiếu. Chi tiết: [SURFACE_IMPORT_20261025.md](SURFACE_IMPORT_20261025.md) §7.
  - **Deploy production** từ working tree (chưa commit): toàn bộ thay đổi 2026-10-25 trong CHANGELOG này (nhóm/phân công/nhập thư mục, R2 code chưa bật, tối ưu render, COCO trong editor, crop). Lần chạy đầu tạo bảng/cột nhóm bằng `initializeSchema` (chỉ thêm).
  - Thêm `.vercelignore` ở gốc repo: deploy từ gốc trước đây tải cả `drive/` (414 MB) và `annotation-tool/artifacts/` (591 MB) nên CLI báo "Upload aborted"; deploy bằng `npx vercel@latest --prod --yes --archive=tgz`.
- **Kiến trúc/ảnh hưởng:** không đổi code app trong bước này. Người không phải ADMIN chỉ thấy nhóm được giao (GROUPS_AND_IMPORT §6); tại thời điểm kiểm tra, ảnh đã được chia nhóm theo giống trên Home (không do agent làm).
- **Người dùng xác nhận (2026-10-25):** giữ kích thước ảnh cùng polygon, không scale, chỉ crop phần đen; deploy Vercel, đăng nhập trên web bằng tài khoản ADMIN trong env và test.
- **Đã kiểm chứng:** build dataset crop (117 ảnh, phần trong ảnh giống từng pixel bản gốc, mọi pixel thịt nằm trong khung); E2E dev server cô lập 117/117 + Chrome headless mở editor. Backup chỉ đọc trước khi thay (`server-backup-20261025-before-surface-crop`). Sau khi thay: 128 hàng, 11 ảnh `_01` giống hệt backup, 351/351 Blob trùng SHA-256. typecheck/lint sạch (test 184/26 và build đã chạy trước bước này, chỉ script/tài liệu đổi sau đó). Deployment `● Ready`, alias https://bitter-melon-annotation.vercel.app. Trên production: `/api/health` đủ cấu hình; đăng nhập ADMIN qua API và qua form thật (Chrome headless, không bấm nút seed) vào được Home, không lỗi console; API editor (GET, không xin khóa) của cả 117 ảnh mới đúng kích thước/số polygon, khi đã warm 1,1–2,4 s cho ảnh nặng nhất (lần gọi đầu sau deploy 51 s); byte ảnh/prediction của 3 ảnh mẫu trùng manifest, thumbnail WebP tạo được.
- **Chưa kiểm chứng:** mở editor (xin khóa, vẽ, lưu) trên production — cố ý không làm để không tạo khóa/bản nháp trên ảnh thật; tài khoản người gán nhãn; thiết bị thật.
- **Tài liệu đã cập nhật:** SURFACE_IMPORT_20261025 §1/§7, trạng thái deploy trong GROUPS_AND_IMPORT, EDITOR_RENDERING, EDITOR_PIPELINE, ARCHITECTURE; `docs/vercel-cicd.md` gốc repo.

## 2026-10-25 — Nhập 117 ảnh surface (COCO 1.0) lên production với polygon ít điểm

- **Thay đổi:**
  - `mask-pixels.ts` thêm `compactPolygon` (contour nửa pixel + Douglas–Peucker, hạ bậc từng ring khi rỗng/cắt nhau/lỗ lọt ngoài, cuối cùng giữ biên chính xác). Chỉ script nhập dùng; editor không đổi.
  - Script mới: `scripts/build-surface-dataset.mjs` (run COCO 1.0 → manifest/ảnh/prediction/prelabel cục bộ, dung sai tự động = ¾ pixel ảnh notebook xử lý, tối thiểu 1 px), `scripts/import-surface-dataset.mjs` (chỉ thêm ảnh mới vào dataset production, cần backup đã kiểm, dry run mặc định).
  - **Dữ liệu production:** thêm 117 ảnh (11 giống, bỏ 11 ảnh `_01` đã gán nhãn) vào dự án "Bitter Melon V7 Prelabel": 16.606 instance `w*`, 2,33 triệu → 0,97 triệu điểm (×0,42). Blob dưới `datasets/surface-20261024T233503-6d65f3139d8f/`. Chi tiết, số liệu và hoàn nguyên: [SURFACE_IMPORT_20261025.md](SURFACE_IMPORT_20261025.md).
- **Kiến trúc/ảnh hưởng:** không đổi API, schema, type, editor, export, save policy, khóa. Production chỉ được **thêm** 117 hàng `dataset_files` + 352 Blob; 11 hàng cũ, annotation, version và manifest nguồn của dự án giữ nguyên (đã đối chiếu với backup).
- **Người dùng xác nhận (2026-10-25):** đưa run `surface-20261024T233503-6d65f3139d8f` lên server, bỏ ảnh `_01` đã gán nhãn, chuyển sang polygon chuẩn website, ít điểm.
- **Giả định của agent (chưa được người dùng xác nhận):** mỗi vùng `flesh` liên thông là một `w<n>` như 11 ảnh `_01`; giữ cả vùng 1–4 pixel; ảnh gốc 3300×1000 không crop; dung sai tự động như trên; chưa chia nhóm theo giống (production chưa có tính năng nhóm).
- **Đã kiểm chứng:** `npm run typecheck` sạch; `npm test` **184 test / 26 file** (+4 test `compactPolygon`); `npm run lint` sạch; `npm run build` thành công (env giả); `canvas-browser-check` 21/21. E2E dev server cô lập: *Đồng bộ nguồn* thêm 117/117, API editor của cả 117 ảnh khớp manifest, Chrome headless mở editor không lỗi console. Backup chỉ đọc trước khi ghi (`F:/ANHTHU/1-HCMUS/0-KLTN/server-backup-20261025-before-surface-import`). Sau khi ghi: 128 hàng, 11 hàng cũ giống hệt backup, 351/351 Blob tải lại trùng SHA-256, fingerprint DB/Blob trùng `/api/health` production.
- **Chưa kiểm chứng:** mở ảnh mới trên site production bằng tài khoản thật; hiệu năng ảnh ~35 nghìn điểm trên máy thật; thumbnail lần đầu trên Vercel. Chưa commit, không deploy code.
- **Tài liệu đã cập nhật:** SURFACE_IMPORT_20261025 (mới), README (docs), AGENT_GUIDE (bản đồ ảnh hưởng), ARCHITECTURE (bản đồ code), ENGINEERING_POLICY và `CLAUDE.md` gốc (baseline).

## 2026-10-25 — Tối ưu render editor (paint, chỉnh segment, zoom, tải ảnh, chuyển brush ↔ polygon) và nhập COCO 1.0 trong editor

- **Thay đổi:**
  - Canvas (`editor-canvas.tsx`): cờ bẩn theo từng lớp; ảnh gốc chỉ vẽ lại khi đổi view/kích thước; thêm lớp `draft-layer` cho polygon đang vẽ + khung chọn; image pyramid cho ảnh ≥ 1024 px khi thu nhỏ; `image.decode()` trước khung đầu; tỉ lệ pixel tối đa 1.5×, 1× khi `deviceMemory` < 4 GB; kéo node chỉ thay dirty rectangle của lớp vector qua back buffer; khôi phục vùng polygon khóa bỏ qua khi không có polygon khóa; raster nhị phân dựng trong hình chữ nhật pixel của polygon, ghi thẳng từng đoạn quét; dựng raster khi vào Brush chạy lúc rảnh; file `POLYGON_SET` không tải/chuẩn hóa mask đã lưu; mask dự đoán chuẩn hóa lười khi Khôi phục/Giữ mask gợi ý.
  - Worker (`brush-worker.ts`): thêm `INIT_POLYGONS` (worker tự rasterize từ polygon), kết quả vector gửi dạng typed array (`polygon-pack.ts`, mới).
  - Module mới: `polygon-draft.ts` (lịch sử điểm polygon đang vẽ, tách nguyên hành vi cũ), `vector-identity.ts` (bounds cache không cấp phát + gán id theo IoU dùng lưới, kết quả như quét O(n²)), `polygon-pack.ts`. `mask-pixels.ts` thêm `forEachPolygonSpan` (lõi quét dòng, `rasterizePolygons` dùng lại), `polygonPixelRect`, `normalizeMaskRgba`; `simplifyRing` (chỉ dùng cho LOD hiển thị) thêm bước radial-distance. `canvas-view.ts` thêm `renderPixelRatio`, `photoPyramidSizes`, `photoLevelFor`.
  - Nhập JSON trong editor (`web-import.ts`, nút đổi tên “Nhập JSON polygon / COCO 1.0”): nhận thêm COCO 1.0 cho ảnh đang mở (chọn ảnh theo tên/`external_key`, ánh xạ danh mục tự động, polygon + RLE qua `cocoImagePolygons`); thông báo nêu số annotation bị bỏ qua.
  - Trang `/canvas-browser-check` (dữ liệu giả) thêm cảnh `?many=1` (600 polygon), hiển thị trạng thái undo/selection; thêm `scripts/canvas-browser-check.mjs` (Chrome headless qua DevTools Protocol, không dependency mới).
  - Sửa lỗi: file có `POLYGON_SET` rỗng giữ raster dự đoán/đã lưu trong bộ nhớ dù không hiển thị, nên nét brush đầu tiên làm vùng dự đoán xuất hiện lại. Nay raster luôn khớp polygon.
- **Kiến trúc/ảnh hưởng:** Không đổi API, schema, type dùng chung, định dạng lưu/export, save policy, khóa, mapping chuột/phím. `rasterizePolygons` (dùng ở export, version route, dataset import, script) giữ đúng từng pixel: test so với bản sao nguyên văn của thuật toán cũ trên polygon ngẫu nhiên (lỗ, chồng lấn, tọa độ lẻ, ngoài ảnh). JSON polygon từ worker giống từng byte trước/sau (test). Raster worker khởi tạo từ polygon cho cùng kết quả vector hóa (510 thành phần trên cùng chuỗi nét, trước và sau). Undo/redo, hợp đồng vẽ polygon và Select không đổi.
- **Người dùng xác nhận (2026-10-25):** refactor, cập nhật đầy đủ comment/docs/rule; tối ưu cho thiết bị; bổ sung định dạng COCO 1.0; paint và chỉnh segment không lag; tìm hiểu thuật toán tối ưu render khi zoom, vẽ segment, tải, chuyển paint ↔ polygon; **không phá vỡ tính năng hiện có**, đặc biệt undo từng điểm khi đang vẽ polygon.
- **Giả định của agent (chưa được người dùng xác nhận):** “bổ sung COCO 1.0” được hiểu là cho nút nhập JSON trong editor nhận COCO 1.0 (nhập thư mục COCO ở Home đã có; export không đổi); ánh xạ danh mục tự động, không có hộp thoại; máy < 4 GB vẽ lớp canvas ở 1×; sửa lỗi `POLYGON_SET` rỗng ở trên.
- **Đã kiểm chứng:** `npm run typecheck` sạch; `npm test` 180 test / 26 file qua (158 → 180, chạy lại 2 lần ổn định); `npm run lint` sạch; `npm run build` thành công (env DB/Blob giả). `node scripts/canvas-browser-check.mjs` trên dev server cô lập: 21/21 (undo/redo từng điểm, nút Hoàn tác/Làm lại, double-click, chuột phải, Esc, brush → vector hóa, undo brush, export PNG, zoom, kéo node, dirty rectangle trùng pixel với vẽ toàn bộ trên ảnh chụp ghép lớp). Số đo 4× CPU (chi tiết [EDITOR_RENDERING.md](EDITOR_RENDERING.md) §5): brush → select long task ~800 → ~250 ms; 3 nét brush đầu 111–176 → 0 ms; kéo node p95 khung 50 → 17 ms; mở file polygon bỏ ~500 ms chuẩn hóa mask (CPU profile). Script Node strip-types vẫn import được `mask-pixels.ts`.
- **Chưa kiểm chứng:** thiết bị thật (điện thoại/tablet/laptop yếu), ảnh thật 12 MP ~1600 polygon, Safari/Firefox, production build, mất GPU context thật; workspace (lưu, khóa, đổi file/tab) trên trình duyệt; nhập file COCO thật từ CVAT bằng nút trong editor. Chưa commit, chưa deploy.
- **Tài liệu đã cập nhật:** EDITOR_RENDERING (mới), EDITOR_PIPELINE (pipeline, hợp đồng vẽ polygon, COCO trong editor, invariant), ARCHITECTURE (yêu cầu 12, bản đồ code, việc còn lại), AGENT_GUIDE (bản đồ ảnh hưởng, bẫy đã biết), ENGINEERING_POLICY (baseline, E2E canvas), GROUPS_AND_IMPORT, README (docs), `CLAUDE.md` gốc repo.

## 2026-10-25 — Nhóm ảnh, phân công theo nhóm, nhập thư mục (mặc định / COCO 1.0), Home theo nhóm

- **Thay đổi:** Schema thêm `file_groups`, `group_assignments`, cột `dataset_files.group_id`. Module mới `file-groups.ts`, `coco-import.ts`, `import-plan.ts` (chạy ở trình duyệt), `access-service.ts`, `group-service.ts`, `dataset-import-service.ts`; route mới `GET /api/projects/:id/groups`, `PUT …/groups/:groupId/assignees`, `POST …/groups/auto`, `POST /api/projects/:id/import`. Route sửa: `GET /api/projects` và `GET …/files` lọc theo phân công (thêm `groupId`, `annotationState` nhiều giá trị, trường `group`); `GET /api/files/:id/editor` và `POST …/lock` trả 403 cho ảnh ngoài nhóm được giao; `POST /api/projects` kiểm ADMIN từ DB và nhận `source: 'upload'`. `prelabel-service` tách `parsePrelabelOperations` (hành vi `loadPrelabelOperations` giữ nguyên); `object-store` thêm `datasetObjectReference`. Home (`dashboard.tsx`) trình bày lại: thanh dự án + tiến độ, thẻ nhóm → danh sách ảnh theo nhóm (lọc có đếm, tìm, Làm ảnh tiếp theo), ADMIN có tab Nhập dữ liệu/Quản trị, hộp thoại Phân công, thẻ Chưa phân nhóm + Tự động chia nhóm. Thêm `group-assign-dialog.tsx`, `dataset-import.tsx`, CSS mới cuối `globals.css` (chỉ thêm, dùng token sẵn có).
- **Kiến trúc/ảnh hưởng:** Schema chỉ thêm, idempotent; vân tay schema đổi nên lần khởi động đầu chạy lại các lệnh DDL. Type chỉ thêm (`FileListItem.group?`, `FileGroupSummary`, `FileGroupList`, `UserSummary`, `DatasetImportResult`, `ErrorCode` + `INVALID_DATASET`). Editor không sửa dòng nào, nhưng sidebar/Done & Next nhận danh sách đã lọc và ảnh ngoài nhóm hiện "Không thể mở tệp". Heartbeat/lưu/Hoàn tất/mask, export ZIP/Drive, version, asset route không đổi. **Dữ liệu production có sẵn chưa có nhóm**: sau khi deploy, người gán nhãn không thấy ảnh cho tới khi ADMIN bấm Tự động chia nhóm và Phân công (không có migration tự động).
- **Người dùng xác nhận (2026-10-25):** trình bày lại UX trang chính, giữ design, không sửa trang editor; admin giao việc cho người dùng, người dùng chỉ thấy việc được giao; giao theo nhóm, tải cả thư mục thì mỗi thư mục con (mỗi giống) thành một nhóm; người gán nhãn xem theo nhóm, bấm nhóm thấy danh sách ảnh; tải lên hỗ trợ COCO 1.0, định dạng có sẵn giữ làm mặc định và không bị xóa.
- **Giả định của agent (chưa được người dùng xác nhận):** REVIEWER như ANNOTATOR; một nhóm giao được nhiều người; Cập nhật Drive/Tải ZIP giữ phạm vi cả dự án; từ chối JPEG có EXIF xoay; nhóm = thư mục đầu tiên không phải thư mục cấu trúc (`images`, `annotations`, `predictions`, `prelabels`, `masks`, `default`…), có tùy chọn chia theo tiền tố tên ảnh; gợi ý ánh xạ danh mục COCO theo tên (admin sửa được).
- **Test cũ bị chạm (không đổi assertion):** `editor-prediction.test.ts` thêm `can_access: true` vào dòng DB giả lập vì truy vấn bootstrap có cột mới, và thêm test 403. `api-client.test.ts` đặt timeout 20s riêng cho test gzip ~10 MB: đo được 3.3–3.7s/5s ngay cả ở baseline khi cả bộ chạy song song, thêm file test PGlite là vượt ngưỡng.
- **Đã kiểm chứng:** `npm run typecheck` sạch; `npm test` 158 test / 23 file qua (113 → 158), chạy lại 2 lần ổn định; `npm run lint` 0 vấn đề; `npm run build` thành công. E2E HTTP trên dev server cô lập (PGlite + storage trong thư mục tạm, `/api/health` báo không có DB/Blob thật): 29/29 kiểm tra qua — nhập COCO (polygon + RLE) → mask gợi ý đúng pixel, quyền theo nhóm (dự án/nhóm/ảnh, 403 khóa/editor, 409 nhập lại khi đang sửa, không phải ADMIN không nhập được), nhập định dạng mặc định với 11 ảnh V7 thật từ `drive/prelabel-production` (chỉ đọc) theo tên ảnh thành 11 nhóm, polygon và byte PNG giữ nguyên; Home render, 16 chunk client tải được. Đã dừng server, xóa 1 thumbnail cache do lần thử tạo trong `annotation-storage/thumbnails`.
- **Chưa kiểm chứng:** tương tác trên trình duyệt (không có trình duyệt trong phiên): chọn thư mục, xem trước, ánh xạ danh mục, hộp thoại phân công, bộ lọc, quay về nhóm từ editor, giao diện mobile; ghi lên Vercel Blob/R2 thật; giới hạn 4.5 MB/request trên Vercel; file COCO rất lớn; dữ liệu production. Chưa commit/deploy.
- **Tài liệu đã cập nhật:** GROUPS_AND_IMPORT (mới), ARCHITECTURE, EDITOR_PIPELINE, AGENT_GUIDE, ENGINEERING_POLICY (baseline), README (docs + app), `CLAUDE.md` gốc repo.

## 2026-10-25 — Lớp lưu trữ đối tượng, hỗ trợ Cloudflare R2 (chưa bật)

- **Thay đổi:** Thêm `src/lib/object-store.ts` (+ test) với backend `r2` / `blob` / `filesystem`; `storage.ts` và `drive-service.ts` (đọc `blob:`) gọi qua lớp này; `/api/health` nhận biết R2; thêm dependency `aws4fetch` (ký SigV4, nhỏ, không kéo AWS SDK); thêm `scripts/migrate-blob-to-r2.mjs` (mặc định dry-run); `.env.example` thêm `STORAGE_BACKEND`, `R2_*`; tài liệu [CLOUDFLARE_R2_STORAGE.md](CLOUDFLARE_R2_STORAGE.md).
- **Kiến trúc/ảnh hưởng:** Mặc định không đổi hành vi (không đặt `STORAGE_BACKEND` ⇒ như cũ), nên Vercel không đổi cho đến khi bạn đặt biến. Định dạng `maskStorageKey` và `blob:` giữ nguyên. Một khác biệt có chủ đích: tham chiếu `blob:` của dataset luôn đọc từ Blob/R2, không còn phụ thuộc cách `getBlob` được gọi trực tiếp. Script thao tác dữ liệu vẫn dùng Blob.
- **Người dùng xác nhận (2026-10-25):** tạm giữ Vercel để chạy app, chuyển nơi lưu file sang Cloudflare R2. Phương án chạy cả app trên Cloudflare Containers tạm dừng.
- **Đã kiểm chứng:** `npm run typecheck` sạch; `npm test` 113 test / 18 file qua (98 → 113, thêm 15 của `object-store.test.ts`); `npm run lint` sạch; `npm run build` thành công.
- **Chưa kiểm chứng:** mọi thao tác với R2 thật — R2 chưa bật (API báo cần bật trong dashboard; endpoint S3 lỗi bắt tay TLS). `migrate-blob-to-r2.mjs` chưa chạy. Chưa đo độ trễ; chưa kiểm thử UI.
- **Tài liệu đã cập nhật:** CLOUDFLARE_R2_STORAGE, README (annotation-tool), `.env.example`, ARCHITECTURE, AGENT_GUIDE, ENGINEERING_POLICY (baseline), README (docs).

## 2026-10-25 — Chuẩn bị chạy trên Cloudflare Containers (chưa deploy)

- **Thay đổi:** Thêm `cloudflare/` (Worker `AppContainer`, `wrangler.jsonc`, package riêng), `annotation-tool/Dockerfile`, `.dockerignore`; `next.config.ts` bật `output: 'standalone'` chỉ khi `NEXT_OUTPUT=standalone`; `.gitignore` thêm `.wrangler/`, `.dev.vars*`; tài liệu [CLOUDFLARE_DEPLOY.md](CLOUDFLARE_DEPLOY.md).
- **Kiến trúc/ảnh hưởng:** Không đổi code nghiệp vụ, API, schema. Build Vercel không đổi (biến `NEXT_OUTPUT` không được đặt). Cloudflare là bản song song, cùng database/Blob nếu dùng cùng secret.
- **Người dùng xác nhận (2026-10-25):** Chọn Cloudflare Containers (không dùng Workers/OpenNext, không chỉ dùng R2/DNS). Token Cloudflare đã được cung cấp để thiết lập.
- **Đã kiểm chứng:** token `active`; `cd cloudflare && npx tsc --noEmit` sạch; `wrangler deploy --dry-run --containers-rollout=none` hợp lệ (Worker 54.54 KiB); `npm run typecheck` và ESLint cho `next.config.ts` sạch; bản sao sạch không có `.env*` chạy `npm ci` + `NEXT_OUTPUT=standalone npm run build` thành công, `server.js` và `sharp` có trong `.next/standalone`; chạy thử `node server.js` cô lập: `/login` 200, `/api/projects` không đăng nhập 401, `/api/health` 503 `configuration_required` đúng như khi thiếu cấu hình.
- **Chưa kiểm chứng:** build/chạy image Docker thật (máy chưa có Docker); deploy (account **chưa có Workers Paid**, Containers API từ chối); Workers Builds có build được image không; hành vi trên Cloudflare (cold start, bộ nhớ export ZIP, cookie/Host, Google OAuth callback); `npm test`, `npm run lint` toàn dự án và `npm run build` chế độ Vercel không chạy lại vì không đổi code nghiệp vụ.
- **Tài liệu đã cập nhật:** CLOUDFLARE_DEPLOY, ARCHITECTURE (ghi chú hosting), AGENT_GUIDE, README (docs), `CLAUDE.md`.

## 2026-10-25 — Thiết lập quy định cho Claude và Cloudflare MCP

- **Thay đổi:** Thêm `CLAUDE.md` ở gốc repo; thêm [ENGINEERING_POLICY.md](ENGINEERING_POLICY.md), [AGENT_GUIDE.md](AGENT_GUIDE.md), [README.md](README.md) (mục lục docs) và nhật ký này; thêm `.mcp.json` đăng ký Cloudflare MCP (`cloudflare-api`, `cloudflare-docs`).
- **Kiến trúc/ảnh hưởng:** Không đổi code ứng dụng, schema hay API. Chỉ thêm tài liệu và cấu hình MCP cấp dự án.
- **Người dùng xác nhận (2026-10-25):**
  1. Mọi tính năng mới hoặc thay đổi thành phần khác phải được test và kiểm tra để không ảnh hưởng, làm thay đổi hay phá vỡ chức năng khác.
  2. Luôn viết và cập nhật docs cho điều đã thay đổi: kiến trúc, tính năng được người dùng xác nhận.
  3. Thiết lập Cloudflare MCP cho dự án.
- **Đã kiểm chứng (baseline trước khi thêm docs):** `npm run typecheck` sạch; `npm run lint` không có cảnh báo; `npm test` 98 test / 17 file qua. Không chạy `npm run build` trong lần này vì không đổi code.
- **Chưa kiểm chứng:** Kết nối OAuth tới Cloudflare MCP (cần người dùng approve server và xác thực qua `/mcp`). `claude` CLI không có trong PATH của shell phiên này nên cấu hình được ghi trực tiếp vào `.mcp.json`.
- **Tài liệu đã cập nhật:** `CLAUDE.md`, `annotation-tool/CLAUDE.md`, ENGINEERING_POLICY, AGENT_GUIDE, README (docs), CHANGELOG.

## Lịch sử trước đó (tóm tắt từ tài liệu hiện có)

Nguồn là các tài liệu chuyên đề; mở file tương ứng để xem chi tiết và ngày.

- **2026-10-04** — Xuất ground truth “consistent”: mask Canvas native + viền 2px, COCO RLE suy ra từ cùng một raster. Người dùng chọn `native-canvas-separated.png` cho `8582_01`. → [GROUND_TRUTH_EXPORT.md](GROUND_TRUTH_EXPORT.md)
- **2026-09-14** — Dữ liệu Drive gốc + polygon bảo toàn; thêm version ảnh (ADMIN xem/xóa/đặt làm bản chính); sửa ZIP đủ ảnh/mask/JSON và vectorizer giữ pixel. → [DRIVE_NATIVE_20260914.md](DRIVE_NATIVE_20260914.md), [IMAGE_VERSIONS.md](IMAGE_VERSIONS.md), [ZIP_PIXEL_AUDIT.md](ZIP_PIXEL_AUDIT.md)
- **2026-09-09** — Bàn giao kiến trúc: save policy (nháp local 30s, server khi bấm lưu/đổi tab/file/Hoàn tất), khóa file có TTL, point u vấu `segmentation.wartPoints`, export Drive gồm DRAFT + DONE. Yêu cầu đã chốt nằm ở [ARCHITECTURE.md](ARCHITECTURE.md).
- **Trước đó** — Chuyển hoàn toàn sang Next.js full-stack trên Vercel; instance label `r*`/`w*`; polygon tools; CI/CD GitHub Actions → Vercel (`docs/prelabel-instance-labels.md`, `docs/vercel-cicd.md` ở gốc repo).
