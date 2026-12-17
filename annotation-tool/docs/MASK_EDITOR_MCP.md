# Mask Editor MCP — agent xem mask, tìm lỗi, tạo / sửa / xóa polygon

Cập nhật: 2026-12-17. Mã nguồn: `mcp/mask-editor/` ở gốc repo (gói riêng, ngoài Root Directory `annotation-tool/` của
Vercel, không nằm trong tsconfig/eslint/vitest của app). Hướng dẫn cài đặt chi tiết: `mcp/mask-editor/README.md`.

## 1. Mục đích và quyết định

Cho agent (Claude Code) làm việc với annotation qua MCP thay vì qua trình duyệt: đọc danh sách ảnh, xem ảnh có lớp
polygon, tìm polygon nghi lỗi, rồi lập kế hoạch sửa và ghi.

**Người dùng xác nhận (2026-12-17):**

- Q1: MCP chỉ **xem + sửa polygon**. Không có công cụ kết luận duyệt (Đạt / Cần sửa vẫn do người làm ở `/review`).
- Q2: Sửa ảnh đang `REVIEW` hoặc `DONE` **được phép**, giống người sửa: luật lưu của app đưa ảnh về `DRAFT`. Kế hoạch
  sửa phải hiện cảnh báo `REVIEW → DRAFT` / `DONE → DRAFT` trước khi ghi.

**Agent quyết định (chưa cần người dùng duyệt, đổi được):** MCP gọi HTTP API sẵn có của app như một client đăng nhập,
không truy cập thẳng DB/Blob; mỗi lần ghi theo hai bước *lập kế hoạch → áp dụng*, có nhật ký ghi và hoàn tác (mẫu
giống `cvat-track`).

## 2. Kiến trúc

```mermaid
flowchart LR
  A[Claude Code] -- stdio MCP --> M[mcp/mask-editor]
  M -- cookie auth-token --> API["/api/** (Route Handlers)"]
  API --> S[lock-service / annotation-service]
  S --> DB[(Postgres / PGlite)]
  M --> L[(.state/ nhật ký ghi)]
```

- Không đổi route, schema, type hay service nào của app. MCP dùng: `POST /api/auth/login`, `GET /api/projects`,
  `GET /api/projects/:id/files`, `GET /api/files/:id/editor`, `GET /api/files/:id/assets/image`,
  `POST|DELETE /api/files/:id/lock`, `PATCH /api/files/:id/annotation`.
- Polygon hiện tại lấy đúng như editor (`polygonsFromOperations` trong `editor-workspace.tsx`): thao tác cuối là
  `POLYGON_SET` của annotation, hoặc của prelabel khi chưa có annotation. Mask chỉ có raster (PNG/nét brush) thì không
  sửa được qua MCP: mở một lần trong editor để chuyển sang polygon.
- Lưu: `humanAction: 'MODIFIED'`, `maskOperations: [POLYGON_SET]`, **giữ nguyên** `wartPoints` (point u vấu) và
  `breakpoints` legacy của bản trên server. Version theo luật sẵn có của app (`recordVersion`).
- Dùng lại logic của app bằng import chỉ đọc: `geometry-primitives.ts`, `polygon-labels.ts` (label `r*`/`w*`, mảnh tách
  nhận label mới như Paint (−)), `label-colors.ts` (màu hiển thị).

## 3. Công cụ

| Công cụ | Ghi? | Việc |
| --- | --- | --- |
| `mask_list_projects` | không | Danh sách dự án |
| `mask_list_files` | không | Ảnh trong dự án, lọc trạng thái / khóa / nhóm / tìm kiếm |
| `mask_file_info` | không | Gọi đầu tiên: kích thước, trạng thái, revision, khóa, nguồn polygon, bảng polygon |
| `mask_view` | không | JPEG ảnh + lớp polygon (màu theo label), cắt quanh polygon/khung, kèm công thức đổi tọa độ |
| `mask_get_polygons` | không | Tọa độ chính xác của vài polygon |
| `mask_find_suspects` | không | Polygon nghi lỗi: vòng hỏng, tự cắt, quá nhỏ, ra ngoài ảnh, trùng, chồng lấn, label sai |
| `mask_plan_edits` | không | Lập kế hoạch: `create`, `replace`, `add_region`, `subtract_region`, `merge`, `relabel`, `remove_hole`, `delete` |
| `mask_undo` | không | Lập kế hoạch hoàn tác một lần ghi trước |
| `mask_write_log` | không | Các lần ghi gần nhất (để lấy `write_id`) |
| `mask_apply_plan` | **CÓ** | Ghi kế hoạch thành một revision mới |

### Hướng dẫn cho agent và `GET /api/agent` (2026-12-17)

- Hướng dẫn vận hành cho agent (dữ liệu `r*`/`w*`, quy trình, công thức sửa, luật an toàn, bảng lỗi) nằm **một chỗ**:
  `annotation-tool/src/lib/agent-guide.ts`. Được phục vụ ở:
  - `GET /api/agent`: JSON `{version, guide, workflow, tools, endpoints, mcp, account}`; `GET /api/agent?format=markdown`:
    văn bản. Cần đăng nhập (cookie như mọi `/api/*`), chỉ đọc, `Cache-Control: no-store`.
  - `mcp/mask-editor/AGENT_GUIDE.md`: bản chép sinh bằng `npm run guide:sync` (đừng sửa tay).
  - Server instructions của MCP trỏ tới hai chỗ trên.
- Chống lệch: `agent-guide.test.ts` (app) kiểm mọi endpoint liệt kê có route thật và export đúng method, guide nhắc
  đủ tên công cụ; `test/agent-guide.test.ts` (gói MCP) kiểm danh sách công cụ + cờ ghi khớp server và bản chép còn mới.

## 4. An toàn (invariant)

- **Không chiếm khóa.** `mask_apply_plan` từ chối khi ảnh đang có khóa còn hạn của bất kỳ ai, **kể cả chính tài khoản
  MCP ở phiên khác** (`lockedBySelf`). Lý do: `acquireLock` cho cùng tài khoản nhận lại khóa (2026-11-07), nếu MCP dùng
  tài khoản của một người đang mở ảnh thì sẽ cắt phiên của họ. Nên dùng tài khoản riêng (ví dụ `agent-mcp`).
- Khóa luôn được nhả sau khi ghi, kể cả khi lỗi. Kế hoạch chỉ áp dụng được một lần, hết hạn sau 10 phút, và bị từ chối
  nếu revision hoặc polygon trên server đã đổi kể từ lúc lập.
- URL không phải `localhost` thì phải đặt `MASK_EDITOR_ALLOW_REMOTE_WRITES=1` mới ghi được. Ghi lên production vẫn cần
  người dùng đồng ý như mọi thao tác ghi khác (AGENT_GUIDE §3).
- Không gọi `review`, `done`, `seed`, export, Drive.
- Mật khẩu, cookie, lock token không bao giờ xuất hiện trong kết quả công cụ, log, nhật ký ghi; không ghi vào `.mcp.json`.
- Người đang mở ảnh trong trình duyệt phải mở lại mới thấy thay đổi của agent.

### Hành vi chi tiết (agent chọn khi cài đặt, đổi được)

- Polygon do MCP tạo hoặc sửa có `meta.source = 'human'`, giống khi người sửa trong editor (Paint, đổi label). Muốn
  phân biệt sửa của agent thì xem người tạo version (tài khoản MCP); thêm giá trị `'agent'` sẽ phải đổi
  `AnnotationPolygonMeta` trong `types/index.ts`, nên chưa làm.
- Polygon có `meta.locked` (khóa trong editor) không sửa được qua MCP.
- `create` bắt buộc có `label` hoặc `kind`, không tự đoán loại.
- Một label có thể gồm nhiều mảnh, nên `mask_view` vẽ `r1 #3` và trả bảng số `#n` → id polygon.
- `add_region` từ chối polygon tự chạm tại một điểm (~16 % polygon prelabel thật); dùng `replace` thay thế.
  `subtract_region` trên polygon đó tách ở các điểm chạm, giống Paint (−), và bảng kế hoạch có cảnh báo.
- Kế hoạch bị coi là đã dùng kể cả khi bị chặn ghi từ xa: lập kế hoạch lại sau khi đổi cấu hình.

## 5. Kiểm thử

- Unit (`npm test` trong `mcp/mask-editor/`, `node:test`): công cụ sửa, nguồn polygon, kiểm nghi lỗi, render, luồng
  áp dụng trên server giả (khóa, xung đột, nhả khóa, chặn từ xa, nhật ký, hoàn tác, không lộ secret), smoke qua stdio.
- End-to-end trên **bản sao cô lập** (PGlite, không `.env*`, biến production để trống, `/api/health` phải trống trước khi
  ghi): `node mcp/mask-editor/e2e/run-e2e.mjs` từ gốc repo. Bản sao ở `F:/ANHTHU/0000000000-kltn-workspace/mcp-e2e-copy`,
  cổng 3263, tự seed ảnh giả và tắt server khi xong. Chi tiết: `mcp/mask-editor/e2e/README.md`.
- Kết quả từng lần: mục 2026-12-17 trong [CHANGELOG.md](CHANGELOG.md).
