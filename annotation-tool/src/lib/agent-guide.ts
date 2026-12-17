/**
 * Hướng dẫn cho agent (AI) làm việc với annotation qua Mask Editor MCP (2026-12-17).
 * Nguồn duy nhất cho: `GET /api/agent` (JSON hoặc markdown), `mcp/mask-editor/AGENT_GUIDE.md` (bản chép, test kiểm
 * khớp) và danh sách công cụ mà test của gói MCP đối chiếu với server thật.
 *
 * File này được gói MCP import trực tiếp bằng Node strip-types: chỉ dùng cú pháp TS xóa được (không enum, không
 * import giá trị từ `@/`), không import module khác.
 */

export const AGENT_GUIDE_VERSION = '2026-12-17';

export interface AgentEndpoint {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  purpose: string;
  /** true: endpoint ghi dữ liệu. Agent chỉ ghi qua `mask_apply_plan` của MCP, không gọi thẳng. */
  writes: boolean;
}

export interface AgentTool {
  name: string;
  writes: boolean;
  purpose: string;
}

/** Endpoint mà MCP (và agent đọc trực tiếp) dùng. Mọi đường dẫn đều cần cookie `auth-token` trừ login. */
export const AGENT_ENDPOINTS: readonly AgentEndpoint[] = [
  { method: 'GET', path: '/api/agent', purpose: 'Hướng dẫn này (JSON; ?format=markdown cho văn bản)', writes: false },
  { method: 'POST', path: '/api/auth/login', purpose: 'Đăng nhập {username, password} → cookie auth-token (24 h)', writes: false },
  { method: 'GET', path: '/api/projects', purpose: 'Danh sách dự án trong quyền', writes: false },
  { method: 'GET', path: '/api/projects/:projectId/files', purpose: 'Ảnh của dự án (annotationState, lockState, groupId, search, page, pageSize)', writes: false },
  { method: 'GET', path: '/api/projects/:projectId/groups', purpose: 'Nhóm ảnh và tiến độ', writes: false },
  { method: 'GET', path: '/api/files/:fileId/editor', purpose: 'Kích thước ảnh, annotation, prelabel, khóa (EditorBootstrap)', writes: false },
  { method: 'GET', path: '/api/files/:fileId/assets/:assetType', purpose: 'assetType = image: ảnh gốc', writes: false },
  { method: 'POST', path: '/api/files/:fileId/lock', purpose: 'Xin khóa sửa (chỉ MCP, trong mask_apply_plan)', writes: true },
  { method: 'PATCH', path: '/api/files/:fileId/annotation', purpose: 'Lưu POLYGON_SET (chỉ MCP, trong mask_apply_plan)', writes: true },
  { method: 'DELETE', path: '/api/files/:fileId/lock', purpose: 'Nhả khóa (chỉ MCP, luôn sau khi lưu)', writes: true },
];

/** Công cụ của Mask Editor MCP. Test `mcp/mask-editor/test/agent-guide.test.ts` đối chiếu với server thật. */
export const AGENT_TOOLS: readonly AgentTool[] = [
  { name: 'mask_list_projects', writes: false, purpose: 'Danh sách dự án' },
  { name: 'mask_list_files', writes: false, purpose: 'Ảnh trong dự án, lọc trạng thái / khóa / nhóm / tên' },
  { name: 'mask_file_info', writes: false, purpose: 'Gọi đầu tiên cho mỗi ảnh: kích thước, trạng thái, revision, khóa, bảng polygon' },
  { name: 'mask_find_suspects', writes: false, purpose: 'Polygon nghi lỗi theo hình học và label (chỉ là gợi ý)' },
  { name: 'mask_view', writes: false, purpose: 'JPEG ảnh + polygon, cắt quanh polygon hoặc khung' },
  { name: 'mask_get_polygons', writes: false, purpose: 'Tọa độ chính xác của tối đa 20 polygon' },
  { name: 'mask_plan_edits', writes: false, purpose: 'Lập kế hoạch sửa, trả plan_id và bảng trước/sau' },
  { name: 'mask_undo', writes: false, purpose: 'Lập kế hoạch hoàn tác một lần ghi' },
  { name: 'mask_write_log', writes: false, purpose: 'Các lần ghi gần nhất (write_id)' },
  { name: 'mask_apply_plan', writes: true, purpose: 'GHI kế hoạch thành một revision mới' },
];

export const AGENT_WORKFLOW: readonly string[] = [
  'mask_list_projects → mask_list_files (lọc annotation_state, ví dụ REVIEW hoặc DRAFT)',
  'mask_file_info: kiểm editable, khóa, nguồn polygon, bảng polygon',
  'mask_find_suspects rồi mask_view (toàn ảnh, sau đó crop_polygon_id từng chỗ nghi)',
  'mask_plan_edits với preview_image: true; đọc bảng và cảnh báo',
  'Hỏi người dùng nếu ghi lên production hoặc thay đổi lớn; rồi mask_apply_plan',
  'mask_view lại để xác nhận; báo cáo write_id cho người dùng',
];

export const AGENT_GUIDE_MARKDOWN = `# Hướng dẫn agent: xem và sửa mask khổ qua qua Mask Editor MCP

Phiên bản ${AGENT_GUIDE_VERSION}. Lấy bản mới nhất: \`GET /api/agent?format=markdown\` (cần đăng nhập).

## 1. Dữ liệu

- Mỗi ảnh là một quả khổ qua. Annotation là danh sách **polygon** tọa độ pixel ảnh gốc (gốc trên-trái), có thể có lỗ.
- Label: \`r<n>\` = **vết gợn** (ridge, \`main_flesh_band\`), \`w<n>\` = **u vấu** (wart, \`wart_flesh\`). Nhiều mảnh có
  thể cùng một label (một đối tượng bị tách), \`mask_view\` vẽ \`r1 #3\`: \`#3\` là số mảnh, bảng kèm ảnh cho id.
- Polygon chạm nhau, chồng lấn nhẹ, lỗ và vùng rất nhỏ có trong dữ liệu thật và có thể đúng. Không "dọn" hàng loạt.
- **Point u vấu** ("chấm điểm" = tọa độ click, không phải điểm số) là dữ liệu riêng: MCP không đọc sửa, luôn giữ nguyên.
- Trạng thái ảnh: \`UNSTARTED\` (chỉ có prelabel) → \`DRAFT\` (đang sửa) → \`REVIEW\` (chờ duyệt) → \`DONE\` (hoàn thành).

## 2. Quy trình

1. \`mask_list_projects\` → \`mask_list_files\` (lọc \`annotation_state\`).
2. \`mask_file_info\` **trước tiên** cho mỗi ảnh. \`editable: false\` (mask chỉ có raster, đang bị khóa) thì dừng và báo.
3. \`mask_find_suspects\` cho gợi ý, rồi **luôn nhìn** bằng \`mask_view\`: cả ảnh, sau đó \`crop_polygon_id\` từng chỗ.
   Gợi ý chỉ dựa trên hình học, không phải kết luận. Cần tọa độ chính xác thì \`mask_get_polygons\`.
4. Lỗi thật thường gặp: biên polygon lệch khỏi mép vết gợn / u vấu; u vấu bị bỏ sót; sai loại label (\`r\` ↔ \`w\`);
   mảnh vụn rất nhỏ không ứng với gì trên ảnh; polygon tự cắt; hai polygon trùng nhau.
5. \`mask_plan_edits\` với \`preview_image: true\`. Đọc bảng trước/sau và mọi cảnh báo, xem ảnh preview.
6. \`mask_apply_plan\` (công cụ ghi duy nhất). Sau đó \`mask_view\` lại và báo người dùng \`write_id\`.
7. Sai thì \`mask_undo {write_id}\` → \`mask_apply_plan\`. Quên \`write_id\` thì xem \`mask_write_log\`.

## 3. Công thức sửa

| Muốn | Thao tác |
| --- | --- |
| Nới biên ra một chút | \`add_region {id, nodes}\`: vẽ vùng nhỏ chồng lên biên cần nới (phải chạm polygon) |
| Cắt bớt phần thừa | \`subtract_region {id, nodes}\`: vùng phủ phần thừa. Vỡ thành nhiều mảnh: mảnh lớn giữ label, mảnh khác nhận label mới cùng loại |
| Vẽ đối tượng bị sót | \`create {nodes, kind: 'wart'}\` (hoặc \`label\`), label mặc định là số kế tiếp |
| Sai loại / sai số | \`relabel {id, label}\` |
| Gộp mảnh của một đối tượng | \`merge {ids, label?}\` (kết quả phải liền một khối) |
| Bỏ lỗ sai | \`remove_hole {id, hole_index}\` |
| Xóa mảnh vụn / trùng | \`delete {id}\` |
| Vẽ lại hẳn | \`replace {id, nodes, holes?}\`; với polygon nhiều nghìn đỉnh ưu tiên add/subtract_region |

- Tọa độ từ \`mask_view\`: \`x gốc = crop[0] + x_ảnh / scale\`, \`y gốc = crop[1] + y_ảnh / scale\`.
- Id polygon: id đầy đủ hoặc tiền tố duy nhất ≥ 6 ký tự.
- Một kế hoạch có thể gồm nhiều thao tác (≤ 100), áp dụng theo thứ tự, thành **một** revision.

## 4. Luật an toàn (bắt buộc)

- **Không bao giờ chiếm khóa.** Ảnh đang mở ở bất kỳ phiên nào (kể cả chính tài khoản này ở tab khác) thì apply từ
  chối. Chờ, không thử lại dồn dập, không tìm cách vòng qua.
- Sửa ảnh \`REVIEW\`/\`DONE\` đưa ảnh về \`DRAFT\` (kế hoạch cảnh báo). Nói rõ với người dùng trước khi làm.
- **Không có công cụ Đạt / Cần sửa**: duyệt là việc của người ở trang \`/review\`. Không gọi \`/review\`, \`/done\`, export,
  Drive, \`/api/seed\` bằng tay.
- Ghi lên app không phải localhost (production) cần người dùng đồng ý **cho từng lần ghi** và cờ
  \`MASK_EDITOR_ALLOW_REMOTE_WRITES=1\` do người dùng đặt.
- Kế hoạch dùng một lần, hết hạn sau 10 phút, bị từ chối nếu ảnh đã đổi: lập lại kế hoạch, đừng ép.
- Không in, không lưu mật khẩu, cookie, token.

## 5. Lỗi thường gặp

| Thông báo | Làm gì |
| --- | --- |
| \`locked by …\` / \`locked by THIS account in another session\` | Chờ người kia đóng ảnh; báo người dùng |
| \`the file changed since the plan\` | \`mask_file_info\` lại, lập kế hoạch mới |
| \`raster\` / \`editable: false\` | Người dùng mở ảnh một lần trong editor để chuyển sang polygon |
| \`region does not touch polygon\` | Vùng không chạm polygon: dùng \`create\` hoặc vẽ vùng chồng lên biên |
| \`intersects itself\` | Thứ tự đỉnh tạo đường cắt chéo: sắp xếp lại đỉnh theo vòng |
| \`remote … MASK_EDITOR_ALLOW_REMOTE_WRITES\` | Không tự đặt cờ; hỏi người dùng |
| \`save failed … may not have happened\` | \`mask_file_info\` xem revision trước khi làm gì tiếp |
`;

export interface AgentGuidePayload {
  version: string;
  guide: string;
  workflow: readonly string[];
  tools: readonly AgentTool[];
  endpoints: readonly AgentEndpoint[];
  mcp: { server: string; registration: string; docs: string };
}

export function agentGuidePayload(): AgentGuidePayload {
  return {
    version: AGENT_GUIDE_VERSION,
    guide: AGENT_GUIDE_MARKDOWN,
    workflow: AGENT_WORKFLOW,
    tools: AGENT_TOOLS,
    endpoints: AGENT_ENDPOINTS,
    mcp: {
      server: 'mask-editor',
      registration: '.mcp.json (repo root); credentials from env or mcp/mask-editor/.env, never in .mcp.json',
      docs: 'annotation-tool/docs/MASK_EDITOR_MCP.md, mcp/mask-editor/README.md, mcp/mask-editor/AGENT_GUIDE.md',
    },
  };
}
