# Mask Editor MCP

MCP server (stdio) cho phép agent (Claude Code) **xem mask, tìm polygon đáng ngờ và tạo / sửa / xóa polygon** của
Bitter Melon Annotation Tool, **chỉ qua HTTP API có sẵn của app** (không đọc/ghi DB trực tiếp). Tài liệu thiết kế:
`annotation-tool/docs/MASK_EDITOR_MCP.md`. **Agent đọc trước:** [AGENT_GUIDE.md](AGENT_GUIDE.md) (sinh từ
`annotation-tool/src/lib/agent-guide.ts`, cũng có ở `GET /api/agent?format=markdown`). Quyết định của người dùng (2026-12-17):

- **D1.** Chỉ xem + sửa. **Không có tool duyệt** (Đạt / Cần sửa vẫn do người làm ở `/review`). Server không bao giờ gọi
  `/review`, `/done`, `/api/seed`, export hay Drive.
- **D2.** Được sửa ảnh đang `REVIEW` / `DONE`: luật lưu của app đưa ảnh về `DRAFT`. Plan luôn báo trước
  `status REVIEW → DRAFT` / `DONE → DRAFT`.

Gói nằm ngoài Root Directory của Vercel (`annotation-tool`) và ngoài tsconfig/eslint/vitest của app. Phần duy nhất nằm
trong app là hướng dẫn agent (`src/lib/agent-guide.ts` + route `GET /api/agent`); sửa hướng dẫn xong chạy
`npm run guide:sync` rồi `npm test` trong gói này.

## Cài đặt

```bash
cd mcp/mask-editor
npm install          # chỉ cài trong gói này: @modelcontextprotocol/sdk, zod, sharp
npm test             # node:test (thuần + luồng với server giả + smoke stdio)
npm run typecheck    # tsc của app: node ../../annotation-tool/node_modules/typescript/bin/tsc -p .
```

Cần Node ≥ 22.6 (máy này 22.20) và `annotation-tool/node_modules` đã cài (dùng `polygon-clipping` và `typescript` của app).
TypeScript chạy trực tiếp bằng `--experimental-strip-types` + loader `annotation-tool/scripts/resolve-typescript.mjs`,
nên mã chỉ dùng cú pháp xóa được (không enum, không parameter property, không namespace).

## Biến môi trường

| Biến | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `MASK_EDITOR_URL` | `http://localhost:3000` | URL gốc của app (không được chứa user/pass) |
| `MASK_EDITOR_USERNAME` / `MASK_EDITOR_PASSWORD` | — (bắt buộc) | Đăng nhập (`display_name` hoặc email) qua `POST /api/auth/login` |
| `MASK_EDITOR_ALLOW_REMOTE_WRITES` | không đặt | Phải là `1` thì `mask_apply_plan` mới ghi khi host **không** phải `localhost` / `127.0.0.1` / `::1`. Tool đọc chạy ở mọi URL |
| `MASK_EDITOR_STATE_DIR` | `mcp/mask-editor/.state` | Nơi lưu `write-log.jsonl` |
| `MASK_EDITOR_ENV_FILE` | `mcp/mask-editor/.env` nếu có | File `KEY=VALUE` tùy chọn; **chỉ nhận khóa `MASK_EDITOR_*`**, không ghi đè biến môi trường thật |

Thiếu user/pass thì server vẫn khởi động (liệt kê được tool) nhưng mọi tool trả lỗi cấu hình, không gọi app.
Mật khẩu, cookie `auth-token` và lock token **không bao giờ** xuất hiện trong kết quả tool, stderr, lỗi hay write log
(mọi văn bản trả về đi qua bộ lọc secret; test kiểm tra điều này).

**Tài khoản nên dùng:** một tài khoản riêng (ví dụ `agent-mcp`, vai trò ANNOTATOR được giao đúng nhóm, hoặc ADMIN) để
lịch sử version ghi rõ ai sửa. Dùng tài khoản của người thật cũng được, nhưng server sẽ từ chối mọi ảnh tài khoản đó
đang mở ở trình duyệt (xem An toàn).

## Đăng ký với Claude Code

Đã thêm vào `.mcp.json` ở gốc repo (giữ hai mục Cloudflare):

```json
"mask-editor": {
  "type": "stdio",
  "command": "node",
  "args": ["--experimental-strip-types", "--no-warnings", "--loader", "./annotation-tool/scripts/resolve-typescript.mjs", "./mcp/mask-editor/src/server.ts"],
  "env": { "MASK_EDITOR_URL": "${MASK_EDITOR_URL:-http://localhost:3000}" }
}
```

Đường dẫn là tương đối: **khởi động Claude Code tại gốc repo**. Smoke test chạy đúng lệnh này với `cwd` = gốc repo.
User/pass lấy từ môi trường của người dùng hoặc `mcp/mask-editor/.env` (đã gitignore), **không bao giờ** đặt trong
`.mcp.json`. Ví dụ `mcp/mask-editor/.env`:

```env
MASK_EDITOR_URL=http://localhost:3217
MASK_EDITOR_USERNAME=agent-mcp
MASK_EDITOR_PASSWORD=...
```

## Tool

Mọi tool tên `mask_*`, đầu vào kiểm bằng zod (`additionalProperties: false`). Lỗi trả `isError: true` với một dòng lý
do + `Next:` (bước tiếp theo). Id polygon nhận id đầy đủ hoặc tiền tố duy nhất ≥ 6 ký tự (id khớp đúng luôn thắng, vì id
prelabel kiểu `main_1_frag_1_poly_1` là tiền tố của `…_poly_10`). Diện tích px², bbox `[x1, y1, x2, y2]` theo pixel ảnh.

| Tool | Ghi? | Đầu vào bắt buộc | Việc làm |
| --- | --- | --- | --- |
| `mask_list_projects` | đọc | — | id, tên dự án tài khoản thấy được |
| `mask_list_files` | đọc | `project_id` | ảnh: trạng thái, revision, nhóm, khóa (ai, đến khi nào), người gán nhãn; lọc `annotation_state`, `lock_state`, `group_id`, `search`, `page`, `page_size` (≤ 100) |
| `mask_file_info` | đọc | `file_id` | **gọi đầu tiên**: kích thước, trạng thái, revision, khóa, nguồn polygon, `editable`, số point u vấu, bảng polygon |
| `mask_view` | đọc | `file_id` | JPEG ảnh gốc + polygon (tô 35 % màu `labelColor`, viền 2 px, lỗ cắt evenodd, nhãn `r1 #3`), kèm crop/scale: `x gốc = crop[0] + x_ảnh / scale` |
| `mask_get_polygons` | đọc | `file_id`, `polygon_ids` (1–20) | tọa độ chính xác `nodes`, `holes`, label, meta; quá `max_vertices` (mặc định 4000) thì trả `too_many_vertices` |
| `mask_find_suspects` | đọc | `file_id` | `invalid_ring`, `self_intersection`, `tiny`, `out_of_bounds`, `duplicate`, `overlap`, `bad_label`, `kind_mismatch`, `hole_outside`; nặng nhất trước, tối đa 200 dòng |
| `mask_plan_edits` | **không ghi** | `file_id`, `edits` (1–100) | áp lệnh lên bản sao trong bộ nhớ → `plan_id` (10 phút, dùng một lần), cảnh báo, bảng trước/sau, `preview_image` tùy chọn |
| `mask_undo` | **không ghi** | `write_id` | lập plan đảo một lần ghi trước; từ chối nếu ảnh đã đổi từ sau lần ghi đó |
| `mask_write_log` | đọc | — | các lần ghi của MCP này (mới nhất trước): write_id, giờ, ảnh, revision, tóm tắt, `undone_by` |
| `mask_apply_plan` | **GHI** | `plan_id` | ghi đúng một revision mới từ plan (xem An toàn) |

Lệnh trong `edits` (theo thứ tự, lệnh sau thấy kết quả lệnh trước; một lệnh sai thì cả plan bị từ chối, báo số thứ tự):

- `create {nodes, holes?, label? | kind?}` — label mặc định `nextLabel(polygons, kind)`; label phải khớp `^(r|w)[1-9]\d*$`;
  meta `{ semantic, source: 'human' }` (giống editor tạo polygon); id polygon/đỉnh là UUID mới, đỉnh `isAnchor: true`.
- `replace {id, nodes, holes?}` — hình mới, giữ id/label/meta; đỉnh trùng tọa độ đỉnh cũ giữ id đỉnh cũ.
- `add_region {id, nodes}` — hợp vùng vào polygon; kết quả phải là một mảnh (không chạm thì lỗi "use create").
- `subtract_region {id, nodes}` — trừ vùng; nhiều mảnh thì mảnh lớn nhất giữ id/label/meta, mảnh khác nhận label kế tiếp
  cùng loại (`createSplitLabelAllocator`, ví dụ `r3` → `r3` + `r<max+1>`) và `splitPieceMeta` — luật Paint (−) người dùng xác
  nhận 2026-11-28. Trừ hết thì lỗi "use delete".
- `merge {ids (≥ 2), label?}` — hợp vào id đầu tiên; phải thành một mảnh; các polygon còn lại bị xóa.
- `relabel {id, label}` — đổi label và `meta.semantic`.
- `remove_hole {id, hole_index}`, `delete {id}`.

Luật hình học: vòng cần ≥ 3 điểm phân biệt, diện tích khác 0, không tự cắt; đỉnh ngoài ảnh bị kẹp vào `0..width × 0..height`
(có cảnh báo); sau phép boolean, đỉnh không đổi giữ `id` / `isAnchor` (khớp tọa độ, dùng `restoreSourceVertices` như editor,
nên cả đỉnh thẳng hàng bị polygon-clipping bỏ cũng được chèn lại); polygon không bị lệnh nào chạm giữ **nguyên từng byte**
(cùng object, cùng thứ tự). Polygon `meta.locked` (khóa trong editor) không sửa được. Cảnh báo (không chặn) khi chồng mới
lên polygon khác > 5 % polygon nhỏ hơn, khi `REVIEW|DONE → DRAFT`, khi có point u vấu (được giữ nguyên).

## Quy trình agent điển hình

1. `mask_list_projects` → `mask_list_files {project_id, annotation_state?}` để chọn ảnh.
2. `mask_file_info {file_id}` — luôn gọi trước: nguồn polygon, `editable`, khóa, bảng polygon.
3. `mask_find_suspects {file_id}` — chỉ là gợi ý từ annotation, không phân tích ảnh.
4. `mask_view {file_id, crop_polygon_id}` cho **từng** dòng đáng ngờ trước khi sửa; `mask_get_polygons` khi cần tọa độ.
5. `mask_plan_edits {file_id, edits, preview_image: true}` → đọc bảng, cảnh báo và ảnh xem trước.
6. `mask_apply_plan {plan_id}` → trả `write_id`, revision mới, trạng thái `DRAFT`.
7. Sai thì `mask_undo {write_id}` → `mask_apply_plan {plan_id}`; `mask_write_log` để xem lịch sử.

## An toàn

- **Chỉ `mask_apply_plan` ghi.** Các bước: plan còn hạn và chưa dùng (bị đánh dấu đã dùng ngay cả khi ghi thất bại) →
  chặn URL từ xa nếu thiếu `MASK_EDITOR_ALLOW_REMOTE_WRITES=1` (trước mọi request) → `GET /editor` mới: ảnh đang có khóa
  của **bất kỳ ai, kể cả chính tài khoản này ở phiên khác** (`lockedBySelf`) thì từ chối, **không bao giờ chiếm khóa** →
  revision và polygon phải đúng bằng lúc lập plan → `POST /lock` (bị từ chối / `takenOver` do tranh chấp / `baseRevision`
  lệch thì nhả khóa ngay và từ chối) → `PATCH /annotation` → **luôn** `DELETE /lock` trong `finally` (nhả thất bại thì báo;
  khóa tự hết hạn sau ~5 phút, trong lúc đó chính MCP cũng từ chối ảnh này) → ghi write log.
- Không có tool ghi nào khác; không gọi review/done/seed/export/Drive/heartbeat.
- Point u vấu (`segmentation.wartPoints`) và breakpoint cũ (`breakpoints`) gửi lại **đúng giá trị server đang có**.
- Người đang mở ảnh trong trình duyệt phải mở lại mới thấy thay đổi.
- `.env` / `.env.local` của app trỏ production: **không** chạy app với file đó để thử MCP. Thử trên dev server cô lập
  (PGlite) với URL localhost.

### Thân lệnh lưu (giống editor)

```text
{ baseRevision,
  segmentation: { humanAction: 'MODIFIED',
                  wartPoints: <giá trị đang có; bỏ trống nếu không có — server giữ giá trị cũ>,
                  maskOperations: [{ type: 'POLYGON_SET', polygons: <sau khi sửa> }] },
  breakpoints: <annotation.breakpoints, nếu không có thì { state: 'NOT_ANNOTATED', points: [] }> }
```

Editor cũng gửi **một** `POLYGON_SET` duy nhất: mỗi lần sửa polygon, `commitPolygons` đặt
`operationsRef.current = [{ type: 'POLYGON_SET', polygons }]` (editor-canvas.tsx), không giữ lịch sử thao tác. Khi mở lại,
`polygonsFromOperations` chỉ đọc `POLYGON_SET` cuối cùng, nên bản MCP lưu và bản editor lưu mở ra giống hệt nhau.
Không gửi `newVersion`: luật version của app áp dụng (lưu liên tiếp cùng tài khoản gộp vào một "Bản lưu"; version của
tài khoản khác không bị đổi). `wartPoints` không hợp lệ theo `validWartPoints` thì bỏ khỏi body để server tự giữ giá trị cũ
(`normalizeSegmentation`: `segmentation.wartPoints ?? previous.wartPoints`) thay vì trả 400. Body > 1 MB được gzip với header
`x-body-encoding: gzip` mà `request-body.ts` của app hiểu.

## Nguồn polygon và hệ tọa độ

`operations = annotation ? annotation.segmentation.maskOperations ?? [] : prelabelOperations ?? []` (giống
`createServerSeed` + `polygonsFromOperations` trong `editor-workspace.tsx`). Op cuối là `POLYGON_SET` → `saved` /
`prelabel`. Còn op khác (brush, reset) hoặc PNG lưu (`maskStorageKey`) → `raster`: **không sửa được ở đây**, mở ảnh một
lần trong editor và lưu để mask thành polygon. Không có op nào → `none`: sửa được, bắt đầu từ danh sách rỗng (editor đang
hiện raster dự đoán cho ảnh này; sau khi ghi chỉ còn polygon — plan có cảnh báo).

Đã kiểm tra trên dữ liệu thật (chỉ đọc, `drive/prelabel-production`, 11 ảnh, 2026-12-17): schema
`bitter-melon-prelabel-1.1`, `coordinateSpace: image_pixels`, `width × height` của prelabel **trùng kích thước JPEG** ở cả 11
ảnh (không có xoay EXIF), mọi đỉnh là số nguyên nằm trong `0..width × 0..height`, 84–133 polygon/ảnh, ≤ 152 đỉnh/polygon,
không có lỗ. Id prelabel không phải UUID (`main_1_frag_1_poly_1`, đỉnh `…_node_1`) và **một label dùng chung cho nhiều mảnh**
(ví dụ 84 polygon / 20 label) — vì vậy tool luôn làm việc theo id, còn ảnh `mask_view` đánh số `#n`.

## Giới hạn

- Mask raster (brush / PNG / reset về dự đoán) chỉ xem được, không lập plan được.
- Không có quyết định duyệt (Đạt / Cần sửa) — có chủ đích (D1).
- Polygon tự chạm (đỉnh thắt; đo trên dữ liệu thật ≈ 14 % polygon prelabel) bị polygon-clipping tách thành nhiều phần:
  `add_region` lên polygon đó bị từ chối (dùng `replace` với tọa độ từ `mask_get_polygons`), còn `subtract_region` tách cả ở
  điểm thắt (mảnh thêm nhận label mới, giống Paint (−) của editor; plan có cảnh báo riêng).
- `overlap` trên prelabel thật khá nhiều (ví dụ 59 dòng ở `8582_01`, các dải lồng nhau trong dữ liệu) — chỉ là gợi ý.
- Plan nằm trong bộ nhớ: khởi động lại server thì mất plan (lập lại). Write log là file JSONL cục bộ (đủ polygon trước/sau).
- Revision gốc của plan là `annotation.revision` (0 khi chưa có annotation) và được so lại với `baseRevision` khi lấy khóa.
- Sửa polygon (hình hoặc label) đặt `meta.source = 'human'` như editor (Paint, đổi label); các khóa meta khác giữ nguyên.

## Mã dùng lại từ app (chỉ đọc, import tương đối)

`geometry-primitives.ts` (clipping, `normalizeRing`, `ringSelfIntersects`, `maskClipGeometry`, `restoreSourceVertices`…),
`polygon-labels.ts` (`nextLabel`, `createSplitLabelAllocator`, `splitPieceMeta`, `semanticForLabelKind`, `polygonLabelKind`),
`label-colors.ts` (`labelColor`), `wart-points.ts` (`validWartPoints`). Import `@/types` của các file này chỉ là type nên bị
xóa khi chạy; `tsconfig.json` của gói ánh xạ `@/*` cho tsc. **Bản sao duy nhất:** hàm `toShapes` trong `src/edits.ts` chép từ
`polygon-paint.ts` (hàm đó không export, và import `polygon-paint.ts` sẽ kéo theo `mask-anchor` / `mask-cut`).

## Cấu trúc

```text
src/server.ts      MCP entry (stdio), đăng ký tool, lọc secret mọi kết quả
src/config.ts      biến môi trường + file .env tùy chọn, chặn ghi URL từ xa
src/api-client.ts  cookie đăng nhập, đăng nhập lại một lần khi 401, ánh xạ lỗi
src/polygons.ts    nguồn polygon hiện tại, thống kê, phân giải id/tiền tố
src/edits.ts       bộ máy sửa thuần (plan), bảng trước/sau, cảnh báo chồng
src/suspects.ts    các phép kiểm tra thuần
src/render.ts      vẽ lớp phủ bằng sharp (crop → resize → SVG theo pixel đầu ra)
src/plans.ts       kho plan trong bộ nhớ (10 phút, dùng một lần)
src/write-log.ts   write log JSONL trong thư mục state
src/tools.ts       10 handler + schema zod + mô tả/annotation
test/              node:test (Worker A); e2e/ là harness end-to-end của Worker B
```
