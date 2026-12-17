# Kế hoạch 2026-12-01: một Người làm cho mỗi ảnh, ghi nhận duyệt, Đạt Bản nháp từ /review

Trạng thái: **kế hoạch, chưa cài đặt, chờ người dùng duyệt** (Agent P viết, 2026-12-01). Không có dòng code, test hay dữ liệu nào bị sửa khi viết tài liệu này.

Tài liệu này thay quyết định **D1** của [PLAN_20261128](PLAN_20261128_ASSIGN_REVIEW_PAINT_CUT.md) (quyền cộng dồn nhóm ∨ ảnh) bằng mô hình **một Người làm cho mỗi ảnh**. Theo yêu cầu của người dùng, trước khi duyệt kế hoạch phải có: định nghĩa đã chốt, cơ chế dữ liệu chính xác, kiến trúc, luồng thao tác. Các điểm chưa chốt nằm ở §10 dưới dạng câu hỏi, mỗi câu có khuyến nghị. Agent thực thi **không được tự chọn thay người dùng** ở các câu đó.

Đọc trước (bắt buộc, theo `CLAUDE.md`): `AGENT_GUIDE.md`, `ENGINEERING_POLICY.md`, `REVIEW_AND_ASSIGNMENT.md`, `GROUPS_AND_IMPORT.md`, `ARCHITECTURE.md` (yêu cầu 9, 19–24), PLAN_20261128 §1–§4, critique `.impeccable/critique/2026-12-01T10-20-44Z__annotation-tool-src-components-dashboard-tsx.md`.

Số dòng không được ghi ở đây có chủ đích: Agent H (thẻ ảnh "Người label") và Agent R (mobile panel, Đạt & Tiếp theo, phím tắt, `?tab=review`) đang sửa `dashboard.tsx`, `review-workspace.tsx`, `editor-workspace.tsx`, `globals.css` cùng lúc. Grep theo tên hàm trước khi sửa.

Baseline phải tái lập trước khi sửa (CLAUDE.md, 2026-12-01): 438 test / 42 file, typecheck + lint sạch, build qua, `canvas-browser-check` 93/93. Working tree đang bẩn có chủ đích: 31 file sửa chưa commit (`git diff --stat`: +1031 / −190) và các file mới của PLAN_20261128 (`assignment-display.ts`, `home-filters.ts`, `paint-subtract.ts`…). Kế hoạch này dựa trên working tree đó, không dựa trên `HEAD`.

---

## 1. Quyết định của người dùng (xác nhận 2026-12-01)

Ghi nguyên văn theo lời người dùng chuyển qua coordinator.

| # | Quyết định (người dùng xác nhận 2026-12-01) | Ai làm |
| --- | --- | --- |
| U1 | "Người label" trên thẻ ảnh mang cả hai nghĩa. Ảnh **đã được làm**: người lưu hoặc gửi cuối cùng. Ảnh **Chưa làm**: người được giao. Cảnh báo hổ phách chỉ hiện khi ảnh **Chưa làm và không có người được giao**. | Agent H đang cài đặt |
| U2 | Mỗi ảnh có **đúng MỘT "Người làm"**. **"Phân công nhóm" trở thành thao tác hàng loạt** điền trường đó cho từng ảnh, với hai chế độ: chỉ điền ảnh còn trống, hoặc ghi đè. Quyết định này **THAY THẾ D1** (quyền cộng dồn nhóm ∨ ảnh). | Kế hoạch này |
| U3 | **`/review` là bề mặt duyệt chính.** Tab Review trong editor theo **cùng luật**. | Agent R làm phần không đổi mô hình dữ liệu (mobile panel, Đạt & Tiếp theo, phím tắt, `?tab=review`). Kế hoạch này làm phần còn lại |
| U4 | **Quyền duyệt giữ như hiện nay**: ai xem được ảnh thì duyệt được ảnh đó. **Không cấm tự duyệt.** | Giữ nguyên |

Những chỗ bị U2 thay thế, phải sửa tài liệu khi cài đặt:

- PLAN_20261128 D1, AD1 không liên quan; ghi chú "thay bởi U2 trong PLAN_20261201" ở D1.
- `ARCHITECTURE.md` yêu cầu 9 (giao theo nhóm) và 20, 23 (cộng dồn).
- `REVIEW_AND_ASSIGNMENT.md` §1 (giả định cộng dồn), §3.2 (quyền), §3.4 (hiển thị hai nguồn).
- `GROUPS_AND_IMPORT.md` §1 giả định "REVIEWER được đối xử như ANNOTATOR" và §3 (bảng quyền).
- `AGENT_GUIDE.md` §6 hàng `access-service.ts`, §8 bẫy "Quyền xem theo nhóm nằm ở server".

---

## 2. Định nghĩa đã chốt và định nghĩa đề xuất

| Thuật ngữ | Định nghĩa | Nguồn |
| --- | --- | --- |
| **Người làm** (worker) | Một tài khoản duy nhất gắn với một ảnh, lưu trong **một hàng** của bảng `assignments`. Ảnh có thể chưa có Người làm. | U2 |
| **Người label** (hiển thị) | Ảnh đã làm (`DRAFT`/`REVIEW`/`DONE`): `annotations.last_edited_by`. Ảnh `UNSTARTED`: Người làm. Cảnh báo hổ phách: `UNSTARTED` và không có Người làm. | U1 (Agent H) |
| **Phân công nhóm** | Thao tác hàng loạt trên mọi ảnh của nhóm. Điền Người làm theo chế độ **Chỉ ảnh trống** hoặc **Ghi đè**. Không còn là một thuộc tính của nhóm. | U2 |
| **Người duyệt** | Người gửi kết luận Đạt / Cần sửa gần nhất cho ảnh. Đọc từ bản ghi duyệt (§5). | Đề xuất (B) |
| **Bị trả về** | Cờ suy ra, **không phải trạng thái mới**: ảnh đang `DRAFT` **và** bản ghi duyệt mới nhất là `REJECT`. Hoàn tất (→ `REVIEW`) hoặc Đạt thì cờ tự hết. | Đề xuất (B), AD-B2 |
| **Xem được ảnh** | ADMIN; Người làm của ảnh; REVIEWER theo câu hỏi Q1. | U2 + Q1 |
| **Duyệt được ảnh** | = xem được ảnh (U4). | U4 |

Hai trường "Người label" và "Người làm" có thể khác nhau. Ví dụ: An là Người làm, nhưng ADMIN mở ảnh và lưu, nên Người label là ADMIN. Thẻ ảnh theo U1. Bảng ADMIN (§4.6) có cột **Người làm**. Xem Q14.

---

## 3. Kết quả rà soát code (working tree 2026-12-01)

| # | Phát hiện | Vị trí | Hệ quả cho kế hoạch |
| --- | --- | --- | --- |
| F1 | Bảng `assignments(id, dataset_file_id, user_id, assigned_by, created_at)` **không có ràng buộc UNIQUE** trên `dataset_file_id`. Chỉ có index thường `idx_assignments_file_user`. "Mỗi ảnh ≤ 1 người" do service bảo đảm (`FOR UPDATE`, xóa rồi chèn). `FileListItem.assignment` đọc bằng `ORDER BY created_at LIMIT 1`. | `db.ts` (`initializeSchema`), `file-assignment-service.ts`, route `projects/[projectId]/files` | Muốn đảm bảo "đúng một" thì thêm `UNIQUE INDEX`. `initializeSchema` chạy lúc khởi động mỗi lần deploy. Nếu production đang có ảnh trùng hàng, `CREATE UNIQUE INDEX` lỗi, `getDb()` lỗi, **app không chạy được**. Migration phải dọn trùng **trước** khi deploy code có index (§4.4). |
| F2 | Cả ba biểu thức `FILE_ACCESS_SQL`, `GROUP_ACCESS_SQL`, `PROJECT_ACCESS_SQL` đều có nhánh `group_assignments` và nhánh `assignments`. Hợp đồng là đúng hai tham số `(userId, userId)`. | `access-service.ts` | Bỏ nhánh `group_assignments`, giữ hợp đồng hai tham số, nên chỗ gọi không phải sửa. |
| F3 | Chỗ dùng biểu thức quyền (Grep 2026-12-01): routes `files/[fileId]/editor`, `files/[fileId]/lock`, `projects` (GET), `projects/[projectId]/files`; `annotation-service.reviewAnnotation`; `completed-export-service` (cả `PROJECT_ACCESS_SQL` lẫn `FILE_ACCESS_SQL`); `group-service.listGroups`. | Grep `FILE_ACCESS_SQL\|GROUP_ACCESS_SQL\|PROJECT_ACCESS_SQL` | Bảng ảnh hưởng §6. **Gói "Tải ảnh hoàn tất" của người gán nhãn thu hẹp** từ cả nhóm xuống ảnh mình làm. Đây là hệ quả của U2, phải ghi rõ trong CHANGELOG. |
| F4 | Chỗ đọc/ghi `group_assignments`: `group-service.listGroups` (trường `assignees`), `setGroupAssignees` (thay toàn bộ danh sách), route `PUT projects/[projectId]/groups/[groupId]/assignees`, `api-client.setGroupAssignees`, `group-assign-dialog.tsx`. Fixture test chèn thẳng `group_assignments` để cấp quyền: `group-access.test.ts`, `review-service.test.ts`, `file-assignment-service.test.ts`, `completed-export-service.test.ts`. | Grep `group_assignments\|setGroupAssignees` | Bốn file test phải đổi fixture sang `assignments`. `group-access.test.ts` còn phải **đổi kỳ vọng**: giao nhóm không còn cấp quyền. Việc đổi kỳ vọng dựa trên U2, phải ghi vào CHANGELOG. |
| F5 | `annotations.last_edited_by` do `saveDraft`/`submitDone` ghi. Nó **còn** bị ghi bằng id ADMIN bởi các script nhập (`import-drive-native`, `import-flesh-versions`, `import-notebook-dataset`, `activate-native-generated`; script nhập còn đặt `status='DRAFT'`) và bởi "đặt làm bản chính" (`version-service`). | Grep `last_edited_by` | (a) Theo U1, ảnh prelabel đã kích hoạt có thể hiện **ADMIN** là "Người label" dù chưa ai làm. Đây là phần của Agent H; chỉ báo lại, không sửa. (b) Migration **không** được coi `last_edited_by` = ADMIN là bằng chứng có người đã làm ảnh (§4.4, quy tắc M3). |
| F6 | `reviewAnnotation` chỉ đổi `annotations.status` và `dataset_files.annotation_state`. Không lưu ai duyệt, lúc nào, lý do. Body của `POST /review` chỉ có `{ decision, revision }`. | `annotation-service.ts`, route `files/[fileId]/review` | Phần B cần thêm nơi lưu (§5). |
| F7 | `/review` không xin khóa (có chủ đích). Đạt từ `DRAFT` chỉ được khi request mang lock token hợp lệ của chính người duyệt (§4b). Editor chặn Đạt khi `humanAction === 'UNTOUCHED'`, nhưng **chỉ ở client**; server không kiểm. | `reviewAnnotation`, `editor-workspace.tsx` `decideReview` | Phần C (§7). Nếu cho Đạt Bản nháp từ `/review` thì server phải tự kiểm `UNTOUCHED`. |
| F8 | Bộ lọc `assignedTo=next` = ảnh không giao cho **người khác** (ảnh của mình xếp trước). Home dùng nó trong từng nhóm. Done & Next của editor (`claimNextAvailableFile`) lọc giống vậy ở client, trên toàn dự án. Có sẵn bộ lọc `assignedTo=me`, nhưng chưa có UI nào dùng. | route `files`, `dashboard.tsx` `openNextInGroup`, `editor-workspace.tsx` | Luật "next" **không cần đổi** ở server (§4.7). "Việc của tôi" dùng `assignedTo=me`. |
| F9 | Lựa chọn ảnh bị xóa mỗi khi `fileScope` đổi. `fileScope` gồm cả `page`, nên sang trang là mất lựa chọn. Thanh giao chỉ có "Chọn cả trang". `PAGE_SIZE = 20`. API cho tối đa 100 ảnh mỗi trang và 500 ảnh mỗi lần giao. | `dashboard.tsx`, `file-assign-bar.tsx`, `file-assignment-service.ts` | Mô hình lựa chọn mới (§4.6). |
| F10 | "Ảnh cần duyệt tiếp theo" (cả `/review` lẫn editor) lấy ảnh đầu tiên trong 100 ảnh `REVIEW` đang trống. | `review-workspace.tsx`, `editor-workspace.tsx` | Phạm vi của REVIEWER (Q1) quyết định "ảnh tiếp theo" của họ là gì. |
| F11 | Ảnh mới nhập vào một nhóm hiện **tự hiện** với người được giao nhóm. Sau U2, ảnh mới **không có Người làm**, nên chỉ ADMIN (và REVIEWER nếu Q1 = a) thấy, cho tới khi được giao. | `dataset-import-service.ts`, `access-service.ts` | Câu hỏi Q5. |
| F12 | Vai trò `REVIEWER` hiện bị đối xử như ANNOTATOR. Họ chỉ thấy ảnh qua phân công (giả định 2026-10-25, chưa xác nhận). Danh sách chọn người giao gồm mọi tài khoản không phải ADMIN, kể cả REVIEWER. | `GROUPS_AND_IMPORT.md` §1, `file-assign-bar.tsx`, `group-assign-dialog.tsx` | Sau U2, nếu không đổi gì thì REVIEWER **chỉ duyệt được ảnh mà chính họ là Người làm**. Câu hỏi Q1, Q13. |

---

## 4. Phần A: mô hình một Người làm

### 4.1 Ai thấy ảnh nào sau khi đổi

| Vai trò | Thấy ảnh | Ghi chú |
| --- | --- | --- |
| ADMIN | Mọi ảnh (kể cả chưa phân nhóm) | Không đổi |
| ANNOTATOR | Đúng các ảnh mình là Người làm (ảnh đã thuộc nhóm) | **Thu hẹp** so với hôm nay: giao nhóm không còn cấp quyền |
| REVIEWER | **Chờ Q1** | Xem các phương án bên dưới |

Phương án cho REVIEWER (câu hỏi Q1):

| Phương án | Thấy | Hệ quả với U4 (ai xem được thì duyệt được) |
| --- | --- | --- |
| **(a) Khuyến nghị:** mọi ảnh **đã thuộc nhóm** của mọi dự án, quyền như ADMIN với ảnh (xem, duyệt, mở sửa), nhưng **không** có chức năng quản trị (giao việc, nhập, version) | Toàn bộ | REVIEWER duyệt được mọi ảnh, nên luồng "người làm → người duyệt khác" chạy được mà không cần thêm bảng. Cùng với F11: ảnh chưa giao vẫn có người duyệt nhìn thấy. |
| (b) Chỉ ảnh mình là Người làm (như ANNOTATOR) | Rất ít | REVIEWER chỉ duyệt được việc của chính mình. Không ai ngoài ADMIN duyệt được ảnh của người khác, nên vai trò REVIEWER mất nghĩa. |
| (c) Thêm "phạm vi duyệt" theo nhóm, dùng lại bảng `group_assignments` **chỉ cho REVIEWER** | Nhóm được giao duyệt | Giữ được phân vùng. Nhưng bảng cũ đổi nghĩa (dễ nhầm khi đọc dữ liệu cũ), migration phức tạp hơn, và lại có hai khái niệm phân công trên UI (điều critique P1 muốn bỏ). |

**Tương tác với U4:** với ANNOTATOR, U4 cộng U2 nghĩa là **ảnh duy nhất họ duyệt được là ảnh của chính họ**. Tự duyệt không bị cấm (U4), nhưng mọi lần duyệt ảnh của người khác đều phải do ADMIN hoặc REVIEWER làm. Kế hoạch không thêm luật cấm. Kế hoạch chỉ **ghi lại ai duyệt** (§5), để tự duyệt luôn truy vết được. Câu hỏi Q15 hỏi có muốn **đánh dấu** "tự duyệt" trong bảng ADMIN không (không chặn).

### 4.2 Số phận bảng `group_assignments`

Khuyến nghị (Q4 = a): **giữ bảng nguyên vẹn, đóng băng.**

- Code mới không đọc, không ghi bảng này. Không `DROP`, không `DELETE`.
- Bảng là đầu vào của migration (§4.4) và là đường hoàn nguyên: deploy lại code cũ thì quyền theo nhóm hoạt động lại ngay.
- Route `PUT /api/projects/:id/groups/:groupId/assignees` bị gỡ ở Phase 3 và thay bằng thao tác hàng loạt (§4.5). Trong một bản phát hành chuyển tiếp, route trả `410 GONE` kèm thông báo "Phân công nhóm nay là giao Người làm cho từng ảnh", để tab trình duyệt còn chạy bundle cũ nhận lỗi rõ ràng.
- `FileGroupSummary.assignees` giữ trong type (tương thích), luôn trả `[]` và được ghi chú `@deprecated`. Gỡ hẳn ở một thay đổi sau, khi người dùng đồng ý.
- Sau khi người dùng xác nhận mô hình mới đã ổn định một thời gian (mốc do người dùng chọn), có thể xóa bảng bằng một script có backup riêng. **Không nằm trong kế hoạch này.**

### 4.3 Biểu thức quyền mới (`access-service.ts`)

Giữ đúng hai tham số `(userId, userId)` và tên ba hằng, nên mọi chỗ gọi ở F3 không đổi.

```sql
-- Mới: ADMIN, hoặc (nếu Q1 = a) REVIEWER với ảnh đã thuộc nhóm. Tham số 1: userId.
-- Q1 = b thì bỏ nhánh REVIEWER (FULL_VIEW_CHECK = ADMIN_CHECK).
FULL_VIEW_CHECK(alias_group_col) =
  EXISTS (SELECT 1 FROM users access_user WHERE access_user.id = ?
          AND (access_user.role = 'ADMIN'
               OR (access_user.role = 'REVIEWER' AND <alias_group_col> IS NOT NULL)))

-- FILE_ACCESS_SQL (alias df)
( FULL_VIEW_CHECK(df.group_id)
  OR EXISTS (SELECT 1 FROM users access_self WHERE access_self.id = ? AND
       EXISTS (SELECT 1 FROM assignments access_fa
               WHERE df.group_id IS NOT NULL
                 AND access_fa.dataset_file_id = df.id
                 AND access_fa.user_id = access_self.id)) )

-- GROUP_ACCESS_SQL (alias g): nhóm có ít nhất một ảnh mình là Người làm
( FULL_VIEW_CHECK(g.id)
  OR EXISTS (SELECT 1 FROM users access_self WHERE access_self.id = ? AND
       EXISTS (SELECT 1 FROM assignments access_fa
               JOIN dataset_files access_df ON access_df.id = access_fa.dataset_file_id
               WHERE access_df.group_id = g.id AND access_fa.user_id = access_self.id)) )

-- PROJECT_ACCESS_SQL (alias p)
( FULL_VIEW_CHECK(p.id)          -- REVIEWER thấy mọi dự án (Q1 = a)
  OR EXISTS (SELECT 1 FROM users access_self WHERE access_self.id = ? AND
       EXISTS (SELECT 1 FROM assignments access_fa
               JOIN dataset_files access_df ON access_df.id = access_fa.dataset_file_id
               JOIN datasets access_d ON access_d.id = access_df.dataset_id
               WHERE access_d.project_id = p.id AND access_df.group_id IS NOT NULL
                 AND access_fa.user_id = access_self.id)) )
```

- `ADMIN_ACCESS_SQL` **không đổi** (chỉ ADMIN). Các dữ liệu quản trị vẫn chỉ ADMIN thấy: số ảnh chưa phân nhóm, danh sách Người làm theo nhóm, `workload`.
- REVIEWER không thấy ảnh chưa phân nhóm (giữ quy ước A7: ảnh chưa có nhóm chỉ ADMIN thấy).
- Thêm index `CREATE INDEX IF NOT EXISTS idx_assignments_user ON assignments(user_id)` cho "Việc của tôi", `PROJECT_ACCESS_SQL` và `workload`.
- Thêm `CREATE UNIQUE INDEX IF NOT EXISTS uq_assignments_file ON assignments(dataset_file_id)`. Đây là ràng buộc "đúng một" (F1). **Chỉ deploy sau khi migration đã dọn trùng** (§4.4, bước M0).
- Giữ luật "bỏ giao không cắt phiên đang sửa". Bootstrap và xin khóa kiểm quyền; heartbeat, lưu và Hoàn tất không kiểm lại.

### 4.4 Migration dữ liệu production

Script mới `annotation-tool/scripts/migrate-single-worker.mjs`, theo mẫu `import-surface-dataset.mjs`:

- **mặc định dry run**; `--apply` mới ghi;
- `--apply` bắt buộc có đường dẫn snapshot do chính script ghi ở lần dry run;
- chạy bằng `node --env-file=<file env>`.

**Không chạy trên production khi người dùng chưa duyệt rõ ràng.** Duyệt riêng cho từng bước: (1) dry run đọc production; (2) `--apply`. Dry run chạy trong `isolation level repeatable read read only`.

**Thứ tự an toàn:** migration chạy **trước** khi deploy code mới. Dưới code cũ (cộng dồn), các hàng `assignments` mới chỉ là phân công riêng cộng thêm, nên không ai mất quyền xem. Thứ duy nhất đổi ngay là "Làm ảnh tiếp theo" ở nhóm nhiều người (mỗi người chỉ nhận ảnh của mình). Deploy code mới ngay sau đó thì quyền thu hẹp đúng theo kế hoạch.

**Quy tắc tính Người làm cho từng ảnh đã thuộc nhóm** (theo thứ tự, gặp quy tắc nào trước thì dùng):

| # | Điều kiện | Người làm sau migration | Trạng thái |
| --- | --- | --- | --- |
| M0 | Ảnh có **≥ 2 hàng** `assignments` (không nên có, F1) | Giữ hàng có `created_at` sớm nhất (đúng nghĩa `FileListItem.assignment` hôm nay), xóa các hàng còn lại. Ghi từng hàng bị xóa vào snapshot. | Agent quyết (khớp hiển thị hiện tại) |
| M1 | Đã có **đúng 1** phân công riêng | Giữ nguyên | Agent quyết. Phân công riêng đã thắng trong "Làm ảnh tiếp theo" từ 2026-11-24, nên giữ là khớp hành vi đang chạy. |
| M2 | Không có phân công riêng, nhóm được giao **đúng 1 người** | Người đó | Hiển nhiên, không cần hỏi |
| M3 | Không có phân công riêng, nhóm có **N ≥ 2 người**, ảnh `DRAFT`/`REVIEW`/`DONE`, và người làm thật nằm trong N người đó | Người làm thật = người tạo version **"Hoàn tất"** mới nhất. Nếu không có thì `last_edited_by`. Tài khoản ADMIN **không** tính (F5). | **Q3** |
| M4 | Không có phân công riêng, nhóm có N ≥ 2 người, các ảnh còn lại (`UNSTARTED`, hoặc người làm thật không thuộc nhóm hoặc là ADMIN) | Chia cho N người: **liên tiếp** theo `external_key` thứ tự tự nhiên, cân số lượng **sau khi** đã tính các ảnh M3 | **Q2** |
| M5 | Nhóm không giao cho ai | Không có Người làm | Không đổi gì (hôm nay ảnh đó cũng chỉ ADMIN thấy) |
| M6 | Ảnh chưa phân nhóm | Không đụng | Không đổi |

- Migration **không bao giờ** ghi `annotations`, `annotation_versions`, `dataset_files` hay `group_assignments`. `last_edited_by` giữ nguyên, vì nó là lịch sử và là nguồn của "Người label" (U1).
- Hàng mới có `assigned_by = 'system:migrate-single-worker-20261201'` (cột TEXT, không có FK), để hoàn nguyên đúng các hàng script đã tạo.
- **Chạy lại không sinh thay đổi (idempotent):** lần chạy thứ hai phải báo 0 hàng mới, 0 hàng xóa.

**Báo cáo dry run** (in ra màn hình và ghi `migrate-single-worker-<timestamp>.json` vào thư mục snapshot, nằm ngoài repo hoặc trong `artifacts/`, đã gitignore):

1. Số nhóm theo số người được giao: 0 / 1 / N.
2. Với mỗi nhóm có N người: số ảnh theo M1/M3/M4, kế hoạch chia M4 (người → khoảng `external_key`, số ảnh).
3. **Bảng chênh quyền xem:** với mỗi tài khoản không phải ADMIN, số ảnh thấy được dưới biểu thức **cũ** và **mới**, cùng số ảnh mất. Script chạy cả hai biểu thức SQL trên cùng snapshot. Người dùng đọc bảng này trước khi duyệt `--apply`.
4. Số hàng trùng ở M0.
5. Các khóa đang giữ (`file_locks.expires_at > now`): ai đang sửa ảnh nào. Nếu người đó sẽ **không** là Người làm thì cảnh báo (phiên không bị cắt, nhưng lần mở sau sẽ bị 403).
6. Số ảnh `DRAFT`/`REVIEW`/`DONE` có `last_edited_by` là ADMIN (F5). Thông tin này chuyển cho Agent H.

**Backup và hoàn nguyên:**

| Bước | Lệnh / hành động | Cần duyệt |
| --- | --- | --- |
| B0 | Backup đầy đủ bằng script có sẵn `scripts/backup-server.mjs <thư mục mới>` (DB JSON + blob, có SHA-256) | Có (đọc production) |
| B1 | Dry run: `node --env-file=<env> scripts/migrate-single-worker.mjs <thư mục snapshot>`. Ghi snapshot trước-sau của `assignments`, `group_assignments` (chỉ để đối chiếu) và báo cáo | Có |
| B2 | Người dùng đọc báo cáo, trả lời Q2/Q3 cho từng nhóm N người nếu muốn khác khuyến nghị (tham số `--split=contiguous\|round-robin\|none`, `--group-override <file JSON>`) | Người dùng quyết |
| B3 | `--apply`: một transaction. `FOR UPDATE` các hàng `dataset_files` liên quan, chạy M0–M4, kiểm tra hậu điều kiện (không ảnh nào > 1 hàng; số hàng mới = số trong báo cáo). Sai lệch thì rollback cả transaction | **Có, riêng** |
| B4 | Deploy code mới (unique index + quyền mới) | Có (deploy) |
| R1 | Hoàn nguyên dữ liệu: `--rollback <snapshot>` xóa đúng các hàng `assigned_by = 'system:migrate-single-worker-20261201'` và chèn lại các hàng M0 đã xóa | Có |
| R2 | Hoàn nguyên code: deploy lại commit trước. `group_assignments` còn nguyên nên quyền nhóm hoạt động lại. Index UNIQUE vô hại với code cũ | Có |

Giới hạn hoàn nguyên: phân công ADMIN làm bằng UI mới **sau** B4 sẽ còn lại dưới dạng phân công riêng khi quay về code cũ. Như vậy chấp nhận được, nhưng phải nói với người dùng.

### 4.5 API thêm và đổi

| API | Thay đổi | Quyền |
| --- | --- | --- |
| `PUT /api/projects/:id/files/assignee` | Giữ nguyên hợp đồng (1–500 ảnh, `userId \| null`). Service dựa thêm vào unique index | ADMIN |
| **Mới** `POST /api/projects/:id/files/assignee/bulk` | Thao tác hàng loạt, đọc chi tiết bên dưới | ADMIN |
| **Mới** `GET /api/projects/:id/workload` | `[{ userId, displayName, role, total, unstarted, draft, review, done, returned }]` + `{ unassigned }`. Chỉ ảnh đã thuộc nhóm | ADMIN |
| `GET /api/projects/:id/files` | Thêm: `assignedTo=<userId>\|none` (chỉ ADMIN; người khác gửi thì bỏ qua); `returned=1` (Bị trả về, §5); trường `lastReview` trên từng item (§5). `assignedTo=me\|next` giữ nguyên | Như cũ |
| `GET /api/projects/:id/groups` | Bỏ đọc `group_assignments`: `assignees: []` (deprecated). `frameAssignees` giữ tên và nghĩa (Người làm · số ảnh), thêm `unassigned: number` (chỉ ADMIN) và `returned: number` | Như cũ |
| `PUT /api/projects/:id/groups/:groupId/assignees` | Gỡ; một bản phát hành chuyển tiếp trả `410 GONE` (§4.2) | — |
| `GET /api/projects` | Qua `PROJECT_ACCESS_SQL` mới | Như cũ |

**Body của `POST …/assignee/bulk`:**

```json
{
  "scope": { "fileIds": ["…"] }
         | { "filter": { "groupId": "…", "annotationState": "UNSTARTED,DRAFT", "search": "…", "assignedTo": "<userId>|none", "returned": true } },
  "excludeIds": ["…"],
  "userIds": ["<id>"] ,
  "split": "contiguous" | "round-robin",
  "mode": "fill-empty" | "overwrite",
  "skipStates": ["REVIEW", "DONE"],
  "preview": true,
  "expectedCount": 312
}
```

- `userIds` rỗng nghĩa là bỏ Người làm. Một phần tử nghĩa là giao hết cho người đó. Nhiều phần tử nghĩa là chia đều theo `split`.
- `mode: 'fill-empty'` chỉ đụng ảnh chưa có Người làm. `'overwrite'` đụng mọi ảnh trong phạm vi, trừ các trạng thái trong `skipStates` (Q7).
- `preview: true` không ghi gì. Kết quả trả về: `{ matched, changed, unchanged, skipped, plan: [{ userId, displayName, files, firstKey, lastKey }] }`.
- Khi ghi thật (`preview` vắng hoặc `false`), server **tính lại phạm vi trong transaction** (`FOR UPDATE`, thứ tự id như `setFileAssignee`). Nếu `matched !== expectedCount` thì trả `409 SCOPE_CHANGED` và không ghi gì: danh sách đã đổi giữa lúc xem trước và lúc xác nhận.
- Phạm vi `filter` áp `FILE_ACCESS_SQL` của ADMIN như route danh sách và **bắt buộc** `df.group_id IS NOT NULL`. Không có giới hạn 500 ảnh, vì server tự đọc id. Giới hạn an toàn là 20 000 ảnh mỗi lần (AD-A3).
- Hàm chia là hàm thuần `planSplit(files, userIds, split)` trong `src/lib/assignment-split.ts`. Có test riêng, dùng chung cho preview và lúc ghi.
- "Phân công nhóm" = gọi API này với `scope.filter.groupId`.

**Bản đồ ảnh hưởng tới chỗ dùng** (Grep 2026-12-01; Grep lại trước khi sửa):

| Đổi | Chỗ dùng phải kiểm |
| --- | --- |
| `access-service.ts` (3 biểu thức) | routes `editor`, `lock`, `projects`, `projects/[projectId]/files`; `annotation-service.reviewAnnotation`; `completed-export-service` (phạm vi gói hoàn tất thu hẹp); `group-service.listGroups`. Test: `group-access.test.ts` (đổi kỳ vọng), `file-assignment-service.test.ts`, `review-service.test.ts`, `completed-export-service.test.ts`, `editor-prediction.test.ts` |
| `db.ts` (2 index) | Mọi service qua `getDb()`; vân tay `schema_state` đổi nên toàn bộ DDL chạy lại một lần (idempotent); `lock-service`, `version-service`, `export-service` tests |
| `group-service.listGroups`, gỡ `setGroupAssignees` | `dashboard.tsx` (`GroupCard`, `GroupAssignmentSummary`, hero nhóm), `group-assign-dialog.tsx`, `assignment-display.ts` (`describeGroupAssignment`), `api-client.setGroupAssignees`, route `groups/[groupId]/assignees` |
| `types/index.ts`: `FileListItem.lastReview?`, `FileGroupSummary.unassigned?`, `returned?`, `WorkloadRow`, `BulkAssignRequest/Result` | 22+ file import; chỉ thêm trường tùy chọn |
| `api-client.ts`: `bulkAssign`, `getWorkload` | `dashboard.tsx` + component mới |
| route `files` | Home, sidebar editor, Done & Next, `/review` "ảnh tiếp theo", tab toàn dự án (`home-filters.ts`) |

### 4.6 Giao diện hàng loạt (ADMIN)

**Mô hình lựa chọn** (hàm thuần `src/lib/file-selection.ts`, có test):

```ts
type Selection =
  | { kind: 'ids'; ids: Map<string, { externalKey: string; groupId: string }> }
  | { kind: 'filter'; filter: FileFilter; total: number; excluded: Set<string> };
```

- **Giữ qua các trang.** Khóa phạm vi lựa chọn là `[projectId, groupId|overview]`, **không** gồm `page`. Đổi dự án, nhóm hoặc tab tổng quan thì xóa lựa chọn. Đổi bộ lọc hoặc tìm kiếm trong cùng phạm vi thì **giữ**, và thanh ghi "N đã chọn · M không nằm trong bộ lọc hiện tại" (AD-A1).
- **"Chọn tất cả N ảnh đang lọc":** chọn cả trang xong thì hiện dòng "Đã chọn 20 ảnh trên trang này. **Chọn tất cả 312 ảnh đang lọc**". Bấm vào thì chuyển sang `kind: 'filter'`. Bỏ chọn từng thẻ sau đó thì id được thêm vào `excluded`. Gửi lên server dạng `scope.filter` + `excludeIds` + `expectedCount`.
- **Shift chọn khoảng:** nhấp ô thứ nhất làm mốc, Shift + nhấp ô thứ hai thì chọn (hoặc bỏ chọn, theo trạng thái ô thứ hai sau khi nhấp) mọi ảnh giữa hai ô **theo thứ tự đang hiển thị trên trang**. Mốc nằm ở trang khác thì chỉ xử lý như nhấp thường (AD-A2). Hàm `rangeSelect(orderedIds, anchorId, targetId, selectOn)`.
- **Thanh thao tác dính đáy** (sticky), thay `file-assign-bar.tsx`. Chỉ hiện khi đã chọn ≥ 1 ảnh, để bỏ lỗi critique "thanh giao luôn mở".

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ Đã chọn 312 ảnh đang lọc (trừ 3)   [Giao cho… ▾]  [Chia đều cho…]  [Bỏ Người làm]  [Bỏ chọn] │
└──────────────────────────────────────────────────────────────────────────────┘
```

**Hộp thoại "Chia đều cho…" / "Phân công nhóm"** (một component `bulk-assign-dialog.tsx`, thay `group-assign-dialog.tsx`):

```text
┌ Phân công Người làm ─────────────────────────────────────────┐
│ Phạm vi: Nhóm 8582 · 40 ảnh  (hoặc: 312 ảnh đang chọn)       │
│ Người làm   [☑ An] [☑ Bình] [☐ Chi]      (người duyệt: Q13)  │
│ Cách chia   (•) Liên tiếp theo tên ảnh  ( ) Xen kẽ           │
│ Ảnh đã có Người làm  (•) Giữ nguyên  ( ) Ghi đè              │
│                      [☑] Không đổi ảnh Cần review/Hoàn thành  (Q7) │
│ ── Xem trước ─────────────────────────────────────────────── │
│ An    14 ảnh  8582_01 → 8582_14                              │
│ Bình  13 ảnh  8582_15 → 8582_27                              │
│ Giữ nguyên 13 ảnh đã có Người làm                            │
│                                   [Hủy]  [Giao 27 ảnh]       │
└──────────────────────────────────────────────────────────────┘
```

- Xem trước gọi `preview: true` mỗi khi đổi lựa chọn trong hộp thoại (debounce 300 ms).
- Nút chính ghi rõ số ảnh **sẽ đổi**.
- `409 SCOPE_CHANGED` thì hộp thoại tải lại xem trước và báo "Danh sách đã đổi, hãy xem lại".
- Sửa lỗi hiển thị critique nêu: hộp thoại bị ghim góc trên trái do preflight reset `margin` của `dialog`. Component mới đặt `margin: auto`.

**Chia đều: liên tiếp hay xen kẽ** (Q6, khuyến nghị **liên tiếp**):

| | Liên tiếp (khuyến nghị) | Xen kẽ (round-robin) |
| --- | --- | --- |
| Cách chia | Sắp `external_key` theo số tự nhiên (`8582_2` < `8582_10`), cắt thành K khối liền nhau; K người lần lượt nhận ⌈n/K⌉ hoặc ⌊n/K⌋ ảnh (phần dư cho người đầu) | Ảnh thứ i cho người `i mod K` |
| Ưu điểm | Ảnh cùng một quả/chuỗi chụp ở cùng một người, nên nhãn nhất quán hơn. Dễ nói lại: "An: 01–14". Xem trước ngắn | Khi độ khó thay đổi dọc theo tên ảnh, tải công việc đều hơn |
| Nhược điểm | Nếu nửa sau của nhóm khó hơn thì tải lệch | Mỗi người nhận ảnh rải rác, khó nói lại; ảnh liền nhau của cùng một quả rơi vào nhiều người |

**Bảng ADMIN** (`file-table.tsx`, nút chuyển **Lưới | Bảng** cạnh bộ lọc, chỉ ADMIN; nhớ bằng `localStorage` khóa `file-view:<projectId>`):

```text
☐ │ Ảnh                │ Nhóm  │ Người làm        │ Trạng thái          │ Người duyệt
──┼────────────────────┼───────┼──────────────────┼─────────────────────┼──────────────────────
☐ │ [▫] 8582_01        │ 8582  │ An            ▾  │ Hoàn thành          │ Bình · Đạt · 30/11
☐ │ [▫] 8582_02        │ 8582  │ An            ▾  │ Bản nháp · Bị trả về │ Bình · Cần sửa · 01/12
☐ │ [▫] 8582_03        │ 8582  │ — chưa có —   ▾  │ Chưa làm            │ —
```

- Đúng năm cột người dùng nêu: ảnh · nhóm · người làm · trạng thái · người duyệt.
- Cột Người làm là `select` sửa tại chỗ, gọi `PUT …/files/assignee` cho một ảnh.
- Cỡ trang 100 (tối đa của API).
- Lọc thêm theo Người làm (`assignedTo=<id>|none`) và "Bị trả về".
- Nhấp tên ảnh mở `/review/:id`. Nhóm "Mở editor" để trong menu dòng, vì `/review` là bề mặt chính (U3).
- Màn hẹp (< 720 px): bảng chuyển thành danh sách hai dòng mỗi ảnh. Không cuộn ngang toàn trang (critique: tràn 453 px).

**Dải khối lượng theo người trên Home** (`workload-strip.tsx`, ADMIN, đặt dưới thanh tiến độ dự án):

```text
Người làm   [An 42 ▓▓▓▒▒░  · 2 bị trả về]  [Bình 40 ▓▓▒▒░░]  [Chi 12 ▓░░░░░]  [Chưa có người làm 18]
```

- Mỗi chip có tên, tổng số ảnh và thanh 4 đoạn (Chưa làm / Bản nháp / Cần review / Hoàn thành, dùng lại màu `state-badge`). Có thêm "n bị trả về" nếu > 0.
- Nhấp chip thì mở **tab Bảng toàn dự án** lọc theo người đó.
- Chip "Chưa có người làm" màu hổ phách (cùng tông cảnh báo của U1), chỉ hiện khi > 0.
- Dữ liệu lấy từ `GET /workload`. Tải lại sau mỗi lần giao.

### 4.7 "Làm ảnh tiếp theo" sau khi đổi

**Server không đổi luật.** `assignedTo=next` vẫn là "không giao cho người khác, ảnh của mình xếp trước" (F8). Hệ quả theo vai trò:

| Người bấm | Ứng viên | Lý do |
| --- | --- | --- |
| ANNOTATOR | Chỉ ảnh mình là Người làm (vì chỉ thấy các ảnh đó) | U2 |
| ADMIN / REVIEWER (Q1 = a) | Ảnh của mình trước, rồi ảnh **chưa có Người làm**. Bỏ ảnh của người khác | Giữ hành vi 2026-11-24 |

- Trạng thái ứng viên vẫn là `UNSTARTED,DRAFT`, khóa `AVAILABLE`, ảnh `READY`.
- Phạm vi: trong trang nhóm thì trong nhóm (như cũ). Ở tab **Việc của tôi** thì toàn dự án (giống Done & Next của editor).
- **Thứ tự (Q12):** hôm nay sắp theo `external_key`. Khuyến nghị: **Bị trả về → Bản nháp → Chưa làm**, trong mỗi mức theo `external_key`. Cần sửa ở cả route (`ORDER BY`) lẫn `claimNextAvailableFile`. Nếu người dùng chọn giữ thứ tự cũ thì không đổi code chỗ này.

### 4.8 Tab "Việc của tôi" (không phải ADMIN)

- Thêm giá trị `'MINE'` vào `HomeOverview` (`home-filters.ts`). Tab đứng trước "Theo nhóm": **Việc của tôi · Theo nhóm · Cần review (n) · Hoàn thành (n)**.
- Query: `assignedTo=me&grouped=1` cộng bộ lọc con **Cần làm · Bị trả về · Cần review · Hoàn thành**. Dùng lại bộ lọc trong nhóm, thêm `returned=1`.
- Nút **Làm ảnh tiếp theo →** toàn dự án ở đầu tab.
- Thẻ ảnh có tên nhóm (`showGroup`).
- Có là **tab mặc định** của ANNOTATOR không: Q11 (khuyến nghị có). Nhớ tab bằng `last-overview:<projectId>` có sẵn.
- ADMIN không có tab này, vì ADMIN có bảng + dải khối lượng.

---

## 5. Phần B: ghi nhận duyệt

### 5.1 Nơi lưu (Q9, khuyến nghị bảng mới)

| | **Bảng `review_events` (khuyến nghị)** | Cột trên `annotations` |
| --- | --- | --- |
| Cấu trúc | Một hàng cho mỗi lần kết luận, chỉ thêm | `last_review_decision`, `last_reviewed_by`, `last_reviewed_at`, `last_review_note` |
| Lịch sử | Có: trả về hai lần thì thấy cả hai lý do | Mất lịch sử |
| Truy vết tự duyệt (U4) | Đầy đủ | Chỉ lần cuối |
| Chi phí đọc | Subquery "bản ghi mới nhất" có index | Đọc thẳng |
| Rủi ro schema | Chỉ thêm bảng, idempotent | `ALTER TABLE ADD COLUMN`, idempotent |

```sql
CREATE TABLE IF NOT EXISTS review_events (
  id TEXT PRIMARY KEY,
  dataset_file_id TEXT NOT NULL REFERENCES dataset_files(id),
  revision INTEGER NOT NULL,              -- revision được kết luận (không đổi khi duyệt)
  decision TEXT NOT NULL,                 -- 'APPROVE' | 'REJECT'
  from_state TEXT NOT NULL,               -- 'REVIEW' | 'DRAFT' (Đạt thẳng từ Bản nháp)
  to_state TEXT NOT NULL,                 -- 'DONE' | 'DRAFT'
  reviewer_id TEXT NOT NULL REFERENCES users(id),
  worker_id TEXT,                         -- Người làm lúc duyệt (để đếm tự duyệt, không FK để giữ lịch sử)
  note TEXT,                              -- lý do Cần sửa; NULL khi Đạt
  via TEXT NOT NULL,                      -- 'review-page' | 'editor'
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_review_events_file ON review_events(dataset_file_id, created_at);
```

- Ghi **trong cùng transaction** của `reviewAnnotation`, sau khi đổi trạng thái. Nếu ghi lỗi thì cả kết luận bị rollback.
- Không đổi revision, version hay `segmentation_json` (R1 giữ nguyên).
- Ảnh duyệt **trước** thay đổi này không có bản ghi. Cột Người duyệt hiện "—" và tooltip ghi "Duyệt trước 2026-12 (chưa ghi nhận)". **Không** suy đoán ngược từ dữ liệu cũ.
- `via` lấy từ header của client (`X-Review-Surface`). Thiếu header thì ghi `'review-page'`. Trường này chỉ để thống kê, không dùng cho quyền.

### 5.2 Lý do "Cần sửa"

- Body `POST /api/files/:id/review` thêm `note?: string`, cắt khoảng trắng, tối đa 1000 ký tự, chữ thường (React tự escape).
- Có **bắt buộc** khi `REJECT` không: Q8 (khuyến nghị bắt buộc ≥ 1 ký tự, theo critique "Cần sửa không kèm lời nhắn"). Nếu bắt buộc: thiếu thì trả `400 NOTE_REQUIRED`.
- UI ở `/review` và tab Review: bấm **Cần sửa** thì mở ô nhập ngay dưới nút (không dùng hộp thoại), cùng nút **Gửi trả về**. Esc để hủy. Ctrl+Enter để gửi.

### 5.3 Badge và bộ lọc "Bị trả về"

- **Định nghĩa (AD-B2):** `df.annotation_state = 'DRAFT'` **và** `(SELECT decision FROM review_events re WHERE re.dataset_file_id = df.id ORDER BY re.created_at DESC, re.id DESC LIMIT 1) = 'REJECT'`.
  - Người làm sửa và lưu: vẫn `DRAFT`, nên cờ vẫn còn cho tới khi bấm Hoàn tất.
  - Hoàn tất: `REVIEW`, nên cờ hết.
  - Đạt sau đó: bản ghi mới nhất là `APPROVE`, nên cờ hết.
- **Không** thêm giá trị mới cho `annotation_state`. Export, tiến độ và số đếm chỉ biết 4 trạng thái; giữ nguyên.
- `FileListItem.lastReview?: { decision, reviewerId, reviewerName, note, at }`. Trả cho mọi người xem được ảnh: người làm cần đọc lý do.
- Thẻ ảnh: badge **Bị trả về** (đỏ nhạt, cạnh `StateBadge`) và một dòng lý do cắt 1 dòng, có `title` đầy đủ. Agent U sửa `FileCard` **sau khi** Agent H xong.
- Bộ lọc: chip **Bị trả về (n)** trong nhóm và trong "Việc của tôi". Số `n` lấy từ `FileGroupSummary.returned`.

### 5.4 Người làm thấy lý do trong editor

- Bootstrap `GET /api/files/:id/editor` thêm `lastReview` (cùng hình dạng, kèm `reviewerName`).
- `editor-workspace.tsx`, tab **Gán nhãn**: khi `fileState === 'DRAFT'` và `lastReview.decision === 'REJECT'`, hiện khối "Bị trả về · <tên> · <thời gian>" + lý do ở **đầu sidebar phải**, trên `PaintSubtractHint`. Tông đỏ nhạt (Error/50 nền, Error/700 chữ), để khác hổ phách của hướng dẫn Paint (AD9 của PLAN_20261128).
- Khối tự ẩn khi trạng thái rời `DRAFT` (sau Hoàn tất). Không có nút đóng. Không lưu gì vào IndexedDB.
- Panel `/review` và tab Review: mục **Lịch sử duyệt** (tối đa 5 bản ghi mới nhất, từ bootstrap) dưới mục Kết luận.
- Chỉ đọc và hiển thị: không đụng save policy, khóa hay canvas.

---

## 6. Bảng ảnh hưởng tổng hợp

| Vùng | Ảnh hưởng | Kiểm tra |
| --- | --- | --- |
| Quyền (`access-service.ts`, rủi ro cao) | Thu hẹp ANNOTATOR; REVIEWER theo Q1 | Test quyền cho từng vai trò (§8); bảng chênh quyền trong dry run |
| `completed-export-service` | Gói "Tải ảnh hoàn tất" của ANNOTATOR chỉ còn ảnh mình làm; REVIEWER theo Q1 | `completed-export-service.test.ts` đổi fixture, thêm kỳ vọng mới |
| ZIP đầy đủ, Drive | Không đổi (không dùng biểu thức quyền) | `export-service.test.ts` không đổi |
| Khóa, lưu, Hoàn tất, save policy | Không đổi. Bỏ giao không cắt phiên | `lock-service.test.ts`, test sẵn có |
| Nhập dữ liệu | Ảnh mới không có Người làm (Q5) | `dataset-import-service.test.ts` không đổi; thêm kỳ vọng hiển thị "Chưa có người làm" |
| Editor canvas | Không đổi | `canvas-browser-check` 93/93 phải giữ nguyên (chạy vì `editor-workspace.tsx` có sửa) |
| B3 (lưu ngầm hạ trạng thái) | Không sửa (§7.4) | — |

---

## 7. Phần C: Đạt Bản nháp từ `/review`, và phần D

### 7.1 Hiện trạng

`/review` không xin khóa (có chủ đích). Đạt từ `DRAFT` chỉ được trong editor, khi có lock token hợp lệ của chính người duyệt (§4b, người dùng xác nhận 2026-11-25). U3 yêu cầu hai bề mặt **cùng luật**, nhưng hôm nay hai luật khác nhau.

### 7.2 Phương án

| | (C1) Giữ Đạt Bản nháp chỉ trong editor | **(C2) Khuyến nghị: Đạt Bản nháp ngay trong transaction duyệt** | (C3) `/review` xin khóa thật (acquire → review → release) |
| --- | --- | --- | --- |
| Cơ chế | `/review` với ảnh `DRAFT` hiện nút **Mở trong editor để Đạt** → `/editor/:id?tab=review` (Agent R đã làm `?tab=review`) | `reviewAnnotation` cho `APPROVE` từ `DRAFT` **không cần token** khi đủ cả 5 điều kiện bên dưới | Ba request, dùng `acquireLock` hiện có |
| Cùng luật (U3) | Không: hai bề mặt khác nút | Có | Có |
| Rủi ro | Thấp nhất | Xem §7.3 | **Cao**: `acquireLock` cùng tài khoản **nhận lại khóa** của phiên khác (`takenOver`, 2026-11-07). Tab editor khác của chính người duyệt mất khóa giữa chừng. Mạng đứt giữa ba bước thì khóa treo tới khi hết hạn |

Năm điều kiện của C2 (tất cả kiểm trong transaction, đã có `FOR UPDATE` trên `dataset_files` và `file_locks`):

1. `revision === latest_revision`: đúng bản đang xem.
2. **Không có khóa còn hạn của bất kỳ ai, kể cả chính người duyệt**, trừ khi request mang đúng token của khóa đó (đường của editor giữ nguyên). Khóa còn hạn của chính mình ở tab khác thì trả `423 FILE_LOCKED` với câu "Bạn đang mở ảnh này để sửa ở tab khác. Lưu ở đó rồi duyệt."
3. `segmentation.humanAction !== 'UNTOUCHED'`. Server kiểm, hiện chỉ client kiểm (F7). Vi phạm thì trả `409 NOT_REVIEWABLE`.
4. Quyền xem (U4), không đổi.
5. Ghi `review_events` với `from_state = 'DRAFT'`.

"Khóa ngắn" ở C2 chính là khóa hàng của transaction. Không tạo hàng `file_locks`, không heartbeat, nên không có khóa treo.

### 7.3 Rủi ro của C2 (phải nói với người dùng)

- **Bản nháp chưa lên server:** người làm có thể đang có bản nháp IndexedDB mới hơn (timer 30 s chỉ ghi local) mà khóa đã hết hạn (đóng tab). Đạt sẽ chốt bản trên server. Lần sau người làm mở ảnh, editor khôi phục bản local và lưu, nên ảnh `DONE` → `DRAFT`. Đây là cùng một cơ chế đã có với mọi ảnh `DONE` được sửa lại; dữ liệu không mất, nhưng ảnh rời Hoàn thành.
- **Bỏ qua bước Hoàn tất của người làm:** `DRAFT` nghĩa là người làm chưa tuyên bố xong. UI phải xác nhận: nút **Đạt** trên ảnh Bản nháp ghi **Đạt (bỏ qua Hoàn tất)**, kèm câu "Người làm chưa gửi duyệt ảnh này."
- **Version cuối vẫn mang nhãn "Bản lưu"** (như Đạt trong editor hôm nay, REVIEW_AND_ASSIGNMENT §8).
- Ảnh `DRAFT` do import (F5) có `humanAction` khác `UNTOUCHED`. Điều kiện 3 không chặn được ảnh prelabel đã kích hoạt mà chưa ai sửa. **Giả thuyết**, đo trong dry run (§4.4 mục 6).

Phải có người dùng xác nhận (Q10), vì C2 đổi luật server đã chốt 2026-11-25 (thêm đường không token). Nếu chọn C1 thì chỉ đổi UI `/review`, không đổi server.

### 7.4 Phần D: B3 chưa sửa (người dùng hoãn)

**Trạng thái:** chưa sửa, **người dùng hoãn**. Mô tả lỗi: mở ảnh chỉ có raster (ACCEPTED/UNTOUCHED, không có polygon) trong editor, chọn V/P/B thì worker vector hóa và đánh dấu bẩn. Lần đổi tab, đổi file hoặc ẩn trang kế tiếp sẽ lưu, `saveDraft` đặt `DRAFT`, và ảnh `REVIEW`/`DONE` bị hạ về Bản nháp dù người dùng chỉ xem. Nguồn: PLAN_20261128 §3.2 B3. Chưa tái hiện trên trình duyệt.

Liên quan tới kế hoạch này (chỉ ghi lại, không sửa):

- U3 đưa việc duyệt về `/review` (không có editor nên không lưu), nên đường B3 ít bị chạm hơn.
- Với C2, nếu người làm mở ảnh vừa được Đạt và bấm V/P/B, ảnh rời Hoàn thành. Cờ "Bị trả về" **không** bật (bản ghi mới nhất là `APPROVE`), nên ADMIN chỉ thấy ảnh "Bản nháp" bình thường. Bảng ADMIN (§4.6) cho thấy "Người duyệt: Đạt · …" trên một ảnh Bản nháp, nên hiện tượng này **nhìn thấy được**.

---

## 8. Phần E: các phase, tiêu chí chấp nhận, test, chia agent

### 8.1 Thứ tự và phụ thuộc

```mermaid
flowchart LR
  P0[Phase 0<br/>baseline + script migration<br/>trên PGlite] --> P2
  P1[Phase 1<br/>Ghi nhận duyệt B<br/>server] --> P1b[Phase 1b<br/>UI B<br/>sau Agent R]
  P2[Phase 2<br/>Một Người làm<br/>server + quyền] --> P3[Phase 3<br/>UI hàng loạt, bảng,<br/>dải khối lượng, Việc của tôi<br/>sau Agent H]
  P1 --> P3
  P1 --> P4[Phase 4<br/>C: Đạt Bản nháp<br/>nếu Q10 = C2]
  P3 --> P5[Phase 5<br/>Rollout: backup → dry run →<br/>duyệt → apply → deploy]
  P4 --> P5
  P1b --> P5
```

Phase 1 (B) không phụ thuộc mô hình Người làm, nên có thể phát hành trước nếu người dùng muốn.

### 8.2 Chia agent và quyền sở hữu file

Mỗi file chỉ có **một chủ** trong một phase. Các file dùng chung chỉ được **thêm vào cuối** khối đã đánh dấu, không sửa dòng của người khác.

| Agent | Phase | Sở hữu (được sửa) | Chỉ thêm (append) | Không được đụng |
| --- | --- | --- | --- | --- |
| H (đang làm) | — | `dashboard.tsx` (`FileCard`), `assignment-display.ts(+test)`, route `files` (trường Người label) | `globals.css`, `types` | phần khác |
| R (đang làm) | — | `review-workspace.tsx`, phần tab Review của `editor-workspace.tsx` | `globals.css` | phần khác |
| **S** (server một Người làm) | 0, 2 | `access-service.ts`, `db.ts` (2 index), `file-assignment-service.ts`, **mới** `assignment-split.ts(+test)`, **mới** `bulk-assignment-service.ts(+test)`, **mới** `workload-service.ts(+test)`, routes `files/assignee/bulk`, `workload`, `groups/[groupId]/assignees` (410), `group-service.ts`, **mới** `scripts/migrate-single-worker.mjs` + test PGlite; fixture các test ở F4 | `types` (khối `// single-worker`), `api-client.ts` (khối `// single-worker`), route `files` (bộ lọc `assignedTo=<id>\|none` — **sau khi H xong** route này) | UI, `annotation-service.ts` |
| **V** (ghi nhận duyệt) | 1, 1b, 4 | `db.ts` (bảng `review_events`, phối hợp với S: S sửa trước, V thêm sau), `annotation-service.reviewAnnotation`, **mới** `review-event-service.ts(+test)`, route `files/[fileId]/review`, route `files/[fileId]/editor` (trường `lastReview`); Phase 1b: `review-workspace.tsx`, khối "Bị trả về" trong `editor-workspace.tsx` (**sau khi R xong**) | `types` (khối `// review-events`), `api-client.ts`, route `files` (`lastReview`, `returned=1`) | Quyền, dashboard |
| **U** (UI Home) | 3 | `dashboard.tsx` (sau H), **mới** `bulk-assign-dialog.tsx`, `bulk-action-bar.tsx`, `file-table.tsx`, `workload-strip.tsx`, **mới** `file-selection.ts(+test)`, `home-filters.ts(+test)` (`MINE`, `returned`); gỡ `file-assign-bar.tsx`, `group-assign-dialog.tsx` | `globals.css` (khối `/* single-worker UI */`) | Server, editor |

- `db.ts` có hai agent (S, V): làm tuần tự, S trước. Mỗi agent thêm câu lệnh DDL vào **cuối** danh sách `statements`.
- Route `files` có ba agent (H, S, V): H xong thì S, rồi V. Mỗi agent một commit nhỏ riêng nếu người dùng cho commit.
- Tài liệu: mỗi agent tự thêm mục CHANGELOG của mình lên đầu file; đọc lại file ngay trước khi ghi; không sửa mục của agent khác.

### 8.3 Tiêu chí chấp nhận và test từng phase

**Phase 0: baseline và script migration (S)**

1. `git status`; chạy 4 cổng và `canvas-browser-check`, ghi số thật (kỳ vọng 438/42, 93/93 hoặc số mới hơn nếu H/R đã cập nhật CLAUDE.md).
2. Script `migrate-single-worker.mjs` + `migrate-single-worker.test.ts` trên PGlite với fixture tổng hợp:
   - nhóm 1 người → M2;
   - nhóm 3 người: ảnh `DONE` có version "Hoàn tất" của Bình → Bình (M3); ảnh `DRAFT` có `last_edited_by` = ADMIN → chia (M4); ảnh có phân công riêng → giữ (M1);
   - ảnh có 2 hàng `assignments` → giữ hàng sớm nhất (M0);
   - nhóm 0 người, ảnh chưa phân nhóm → không đổi;
   - **chạy lại = 0 thay đổi**; `--rollback` xóa đúng hàng có `assigned_by` của script và trả lại M0;
   - bảng chênh quyền: biểu thức cũ và mới cho đúng số trên fixture;
   - dry run không ghi gì (so số hàng mọi bảng trước/sau).
3. **Dừng.** Báo người dùng và xin duyệt dry run trên production. Không tự chạy.

**Phase 1: ghi nhận duyệt, server (V)**

- Test trước (phải đỏ trước khi cài):
  - `review-service.test.ts` (thêm): `APPROVE`/`REJECT` ghi đúng một `review_events` (`reviewer_id`, `revision`, `from_state`, `to_state`, `note`); bị từ chối (409/423/403) thì không có hàng nào; `REJECT` thiếu `note` → 400 nếu Q8 = bắt buộc; `note` > 1000 ký tự → 400.
  - Route `files`: `returned=1` chỉ trả ảnh `DRAFT` có bản ghi mới nhất là `REJECT`; sau Hoàn tất thì không còn; `lastReview` có trên item.
  - `editor` bootstrap có `lastReview`.
  - `listGroups` có `returned`.
- Tiêu chí: các test cũ của `review-service.test.ts` giữ nguyên kỳ vọng; 4 cổng qua.

**Phase 1b: ghi nhận duyệt, UI (V, sau R)**

- E2E cô lập (PGlite + filesystem tạm, mọi biến production rỗng, `/api/health` báo `database:false`, `blob:false` trước khi ghi):
  - REVIEWER bấm Cần sửa ở `/review` → ô lý do → gửi → ANNOTATOR thấy badge **Bị trả về** + lý do trên thẻ, chip lọc đếm 1, mở editor thấy khối lý do ở đầu sidebar phải;
  - ANNOTATOR sửa, lưu → khối vẫn còn; Hoàn tất → badge hết;
  - Lịch sử duyệt ở `/review` có 1 bản ghi.
- `canvas-browser-check` giữ nguyên (editor-workspace có sửa).

**Phase 2: một Người làm, server (S)**

- Test trước:
  - `group-access.test.ts`: **đổi kỳ vọng** (U2): giao nhóm không còn cấp quyền; Người làm thấy đúng ảnh của mình; ADMIN thấy hết; REVIEWER theo Q1. Ghi từng kỳ vọng đổi vào CHANGELOG kèm "người dùng xác nhận 2026-12-01, U2".
  - `file-assignment-service.test.ts`: unique index chặn hàng thứ hai (chèn thẳng SQL → lỗi); giao lại vẫn thay người cũ.
  - `assignment-split.test.ts`: liên tiếp / xen kẽ; phần dư; thứ tự tên số tự nhiên; 0 người → bỏ giao; 1 người.
  - `bulk-assignment-service.test.ts`: preview không ghi; `fill-empty` không đụng ảnh có người; `overwrite` + `skipStates`; `expectedCount` lệch → 409 và không ghi; người không phải ADMIN (theo DB) → 403; ảnh chưa phân nhóm bị loại; 20 000+ → 400; `excludeIds` được bỏ.
  - `workload-service.test.ts`: đếm đúng 4 trạng thái + `returned` + `unassigned`; chỉ ADMIN.
  - `completed-export-service.test.ts`: phạm vi mới cho ANNOTATOR/REVIEWER.
  - Route `groups/:id/assignees` → 410.
- Tiêu chí: 4 cổng qua; `review-service.test.ts`, `editor-prediction.test.ts` qua sau khi đổi fixture (fixture chỉ đổi nguồn quyền, không đổi kỳ vọng).

**Phase 3: UI Home (U, sau H)**

- Unit: `file-selection.test.ts` (giữ qua trang, xóa khi đổi nhóm, chọn tất cả đang lọc + loại trừ, `rangeSelect` hai chiều, mốc khác trang), `home-filters.test.ts` (`MINE`, `returned`, `assignedTo=<id>|none`).
- E2E cô lập (ADMIN + An, Bình (ANNOTATOR) + Chi (REVIEWER), 45 ảnh tổng hợp trong 2 nhóm):
  - S1: Phân công nhóm 8582 (40 ảnh) chia liên tiếp cho An, Bình → xem trước 20/20 với khoảng tên → Giao → dải khối lượng An 20, Bình 20; An chỉ thấy 20 ảnh của mình.
  - S2: chọn trang 1, sang trang 2, chọn thêm 3 ảnh → thanh ghi 23; Shift chọn 5 ảnh liền nhau.
  - S3: "Chọn tất cả 45 ảnh đang lọc", bỏ 2 → **Giữ nguyên** chỉ điền ảnh trống → đúng 5 ảnh đổi.
  - S4: preview xong, tab khác giao thêm 1 ảnh → xác nhận → 409 → hộp thoại tải lại.
  - S5: bảng ADMIN 5 cột đúng; sửa Người làm tại chỗ; lọc "chưa có".
  - S6: An: tab Việc của tôi mặc định (nếu Q11 = a); Làm ảnh tiếp theo mở ảnh Bị trả về trước (nếu Q12 = a).
  - S7: màn 390 px: bảng thành danh sách, không cuộn ngang; hộp thoại căn giữa.
  - Không có lỗi console; chụp ảnh desktop 1366 px và mobile 390 px.

**Phase 4: Đạt Bản nháp từ `/review` (V, chỉ khi Q10 = C2)**

- `review-service.test.ts` (thêm): Đạt `DRAFT` không token khi không ai giữ khóa → `DONE`, có `review_events.from_state = 'DRAFT'`; có khóa còn hạn của người khác → 423; có khóa còn hạn của chính mình mà không token → 423; `UNTOUCHED` → 409; revision lệch → 409; `REJECT` từ `DRAFT` vẫn bị từ chối; đường có token của editor giữ nguyên.
- E2E: nút "Đạt (bỏ qua Hoàn tất)" trên ảnh Bản nháp ở `/review`; tab Review trong editor cho cùng kết quả (U3).

**Phase 5: rollout (người dùng duyệt từng bước)**

Theo bảng §4.4: B0 → B1 → B2 → B3 → B4. Sau B4, kiểm tra trên production **chỉ đọc**: `/api/health`; số ảnh mỗi người trong `/workload` khớp báo cáo dry run; một tài khoản ANNOTATOR đăng nhập thấy đúng số ảnh. Không gọi API ghi nào nếu người dùng chưa yêu cầu.

### 8.4 Tài liệu phải cập nhật (mỗi agent cho phần của mình)

- `REVIEW_AND_ASSIGNMENT.md`:
  - §1: giả định cộng dồn → U2;
  - §2: sơ đồ trạng thái thêm `review_events` và (nếu C2) `DRAFT → DONE` từ `/review`;
  - §3: viết lại "Người làm", API hàng loạt, bảng, dải khối lượng;
  - §4, §4b: lý do Cần sửa, lịch sử duyệt, Bị trả về;
  - §8: cập nhật câu hỏi đã chốt.
- `GROUPS_AND_IMPORT.md` §1–§4: phân công nhóm = thao tác hàng loạt; bảng quyền mới; REVIEWER theo Q1; ảnh mới nhập chưa có Người làm (Q5).
- `ARCHITECTURE.md`: yêu cầu 26 (U1–U4, ghi đúng nhãn), sửa ghi chú ở 9/20/23; sơ đồ dữ liệu (`review_events`, unique index); bảng API.
- `AGENT_GUIDE.md` §6: hàng `access-service.ts` (bỏ "nhóm được giao"), hàng mới cho `assignment-split.ts`, `bulk-assignment-service.ts`, `workload-service.ts`, `review-event-service.ts`, `file-selection.ts`, `scripts/migrate-single-worker.mjs`. §8: bẫy "unique index trên `assignments` làm `getDb()` lỗi nếu còn hàng trùng, nên migration trước, deploy sau".
- `PLAN_20261128_ASSIGN_REVIEW_PAINT_CUT.md`: ghi chú ở D1 "thay bởi U2, PLAN_20261201".
- `CHANGELOG.md`: mỗi phase một mục; liệt kê test đổi kỳ vọng.
- `CLAUDE.md` gốc: baseline mới.
- `README.md` (docs): đổi trạng thái dòng của tài liệu này khi cài đặt.

---

## 9. Phần F: rủi ro

| # | Rủi ro | Mức | Giảm thiểu |
| --- | --- | --- | --- |
| K1 | Người gán nhãn **mất quyền xem** ảnh đang làm sau khi đổi (nhóm N người, M4 chia cho người khác) | Cao | Bảng chênh quyền trong dry run; M3 giữ ảnh đã làm cho người làm thật; người dùng duyệt từng nhóm (B2) |
| K2 | `CREATE UNIQUE INDEX` lỗi vì còn hàng trùng, `getDb()` lỗi, **app không chạy** | Cao | M0 dọn trùng trong migration **trước** deploy; dry run báo số trùng; Phase 2 có test "index tạo được trên DB đã migrate" |
| K3 | Ảnh mới nhập vào nhóm không ai thấy ngoài ADMIN/REVIEWER (F11) | Trung bình | Chip "Chưa có người làm" trên dải khối lượng; Q5 |
| K4 | Gói "Tải ảnh hoàn tất" của người gán nhãn thu hẹp (F3) | Thấp | Ghi CHANGELOG; nói trước với người dùng |
| K5 | Tự duyệt không ai kiểm (U4 + U2) | Trung bình | `review_events` ghi `reviewer_id` + `worker_id`; Q15 (chỉ đánh dấu, không chặn) |
| K6 | C2: chốt bản server trong khi bản local mới hơn; bỏ qua Hoàn tất | Trung bình | 5 điều kiện §7.2; nhãn nút "bỏ qua Hoàn tất"; Q10 |
| K7 | "Chọn tất cả đang lọc" ghi sai phạm vi do danh sách đổi | Trung bình | Server tính lại phạm vi trong transaction + `expectedCount` → 409 |
| K8 | Đổi Người làm khi họ đang sửa | Thấp | Giữ luật không cắt phiên; dry run và xem trước hộp thoại báo ảnh đang bị khóa |
| K9 | Hiệu năng trên Neon: subquery `review_events` mới nhất cho mỗi ảnh, `workload` theo người | Trung bình | Index `(dataset_file_id, created_at)`, `assignments(user_id)`; đo trên bản copy DB nếu có; giữ một vòng truy vấn cho mỗi request (`Promise.all`) |
| K10 | Agent song song ghi đè nhau (`dashboard.tsx`, route `files`, `db.ts`, `types`, `globals.css`, docs) | Trung bình | Bảng sở hữu §8.2; làm tuần tự theo phụ thuộc; đọc lại file ngay trước khi sửa |
| K11 | Hoàn nguyên sau khi ADMIN đã giao bằng UI mới | Thấp | Ghi rõ giới hạn (§4.4); phân công mới thành phân công riêng dưới code cũ |
| K12 | "Người label" hiện ADMIN cho ảnh import (F5) | Thấp (hiển thị) | Báo Agent H với số đo từ dry run |
| K13 | B3 hạ `DONE` về `DRAFT` mà không có cờ | Trung bình | Người dùng hoãn; bảng ADMIN làm hiện tượng nhìn thấy được (§7.4) |

---

## 10. Câu hỏi mở (cần người dùng trả lời trước khi cài đặt)

Mỗi câu có 2–3 phương án; **in đậm** là khuyến nghị. Câu nào không trả lời thì phase liên quan không bắt đầu.

**Người dùng đã trả lời (2026-12-02):**

- **Q1 = (a)**: REVIEWER thấy mọi ảnh đã thuộc nhóm; xem/duyệt/sửa như ADMIN với ảnh, không có chức năng quản trị.
- **Q2 = (a)** và **Q3 = (a)**: ảnh đã làm giữ người làm thật (người gửi "Hoàn tất" gần nhất, không có thì người lưu cuối; phải thuộc nhóm và không phải ADMIN). Ảnh còn lại chia liên tiếp theo tên ảnh. Ảnh đã giao riêng giữ nguyên. Dry run được duyệt trước khi `--apply`.
- **Q8 = (c)**: **không lưu lý do** "Cần sửa". Chỉ ghi người duyệt, thời điểm, revision, trạng thái trước/sau. Bỏ ô nhập lý do; §5.2, §5.4 và kỳ vọng `NOTE_REQUIRED` trong §8.3 không áp dụng. Badge "Bị trả về" vẫn giữ (§5.3), không kèm lời nhắn.
- **Q10 = (a)**: cho phép Đạt Bản nháp từ `/review` theo C2, với điều kiện server kiểm trong transaction duyệt (§7.2).

- **Q4 = (a)**: giữ `group_assignments`, đóng băng (code không đọc/ghi), làm đường hoàn nguyên.
- **Q13 = (a)**: REVIEWER chọn được làm Người làm, nằm ở nhóm "Người duyệt" riêng trong danh sách chọn.
- **Q5, Q6, Q7, Q9, Q11, Q12, Q14, Q15**: người dùng chọn "dùng hết khuyến nghị", tức phương án in đậm trong bảng dưới.
- **Ngoài bảng, về Người label (U1):** ảnh có `last_edited_by` là ADMIN (nhập prelabel, "đặt làm bản chính") thì **hiện đúng như dữ liệu**: "Người làm · Admin". Không lọc ADMIN.

Mọi câu hỏi mở đã có câu trả lời. Phase 0 (script migration + test trên PGlite) bắt đầu được. Dry run trên production và `--apply` vẫn cần người dùng cho phép riêng từng lần.

| # | Câu hỏi | Phương án | Khuyến nghị và lý do | Chặn phase |
| --- | --- | --- | --- | --- |
| Q1 | Tài khoản **REVIEWER** thấy ảnh nào? | **(a) Mọi ảnh đã thuộc nhóm, xem/duyệt/sửa như ADMIN với ảnh, không có chức năng quản trị** · (b) Chỉ ảnh mình là Người làm · (c) Phạm vi duyệt theo nhóm, dùng lại `group_assignments` cho riêng REVIEWER | (a): đơn giản nhất. Đúng nghĩa U4 (ai xem thì duyệt). Không thêm khái niệm phân công thứ hai. (b) làm vai trò REVIEWER vô nghĩa | 2 |
| Q2 | Nhóm giao cho **N ≥ 2 người**, ảnh chưa ai làm: migration chia thế nào? | **(a) Chia liên tiếp theo tên ảnh, cân số lượng, hiện trong dry run để duyệt từng nhóm** · (b) Chia xen kẽ · (c) Để trống, ADMIN tự giao sau | (a): không ai mất việc ngay sau deploy; người dùng thấy và sửa được trước khi `--apply`. (c) làm người gán nhãn mất ảnh cho tới khi ADMIN giao | 5 (apply) |
| Q3 | Nhóm N người, ảnh **đã làm**: Người làm là ai? | **(a) Người gửi "Hoàn tất" gần nhất, không có thì người lưu cuối, nếu người đó thuộc nhóm và không phải ADMIN** · (b) Bỏ qua lịch sử, chia như ảnh chưa làm · (c) Để trống | (a): người đã làm tiếp tục thấy ảnh của mình. Không suy diễn từ bản ghi của script nhập | 5 |
| Q4 | Bảng `group_assignments` sau khi đổi? | **(a) Giữ nguyên, đóng băng, code không đọc/ghi; xóa (nếu muốn) ở một thay đổi sau** · (b) Xóa ngay sau migration · (c) Đổi nghĩa thành phạm vi duyệt (đi cùng Q1 = c) | (a): là đường hoàn nguyên rẻ nhất, không mất dữ liệu | 2 |
| Q5 | Ảnh **mới nhập** vào một nhóm sau thay đổi? | **(a) Không có Người làm; dải khối lượng báo "Chưa có người làm n", ADMIN giao bằng thao tác hàng loạt** · (b) Màn nhập có thêm ô "Giao cho…" (tùy chọn) | (a): không thêm luật ngầm. (b) tiện hơn nhưng là tính năng mới ở màn nhập; làm sau nếu cần | 2 |
| Q6 | "Chia đều cho…" mặc định là? | **(a) Liên tiếp theo tên ảnh** · (b) Xen kẽ | (a): ảnh cùng quả ở cùng người, dễ nói lại khoảng. Vẫn cho chọn (b) trong hộp thoại | 3 |
| Q7 | Khi **Ghi đè**, ảnh Cần review / Hoàn thành có bị đổi Người làm không? | **(a) Mặc định không đổi (ô "Không đổi ảnh Cần review/Hoàn thành" bật sẵn, bỏ tích được)** · (b) Ghi đè mọi ảnh trong phạm vi | (a): đổi Người làm của ảnh đã xong làm người làm cũ mất quyền xem việc của chính họ. "Người label" vẫn đúng nhờ U1 | 2, 3 |
| Q8 | Lý do **Cần sửa** có bắt buộc không? | **(a) Bắt buộc, 1–1000 ký tự** · (b) Không bắt buộc · (c) Không lưu lý do | (a): người làm cần biết sửa gì (critique: "Cần sửa không kèm lời nhắn"); chi phí một ô nhập | 1 |
| Q9 | Lưu bản ghi duyệt ở đâu? | **(a) Bảng mới `review_events` (lịch sử đầy đủ)** · (b) Cột "lần duyệt cuối" trên `annotations` | (a): giữ lịch sử, truy vết tự duyệt (U4); chỉ thêm bảng, idempotent | 1 |
| Q10 | **Đạt Bản nháp** từ `/review`? | **(a) Cho phép, server kiểm trong transaction duyệt (C2): không ai giữ khóa, đúng revision, không `UNTOUCHED`; nút ghi "Đạt (bỏ qua Hoàn tất)"** · (b) Giữ chỉ trong editor; `/review` hiện nút "Mở trong editor để Đạt" (C1) · (c) Bỏ Đạt Bản nháp ở cả hai nơi | (a): đúng U3 (cùng luật), không tạo khóa treo, không cướp khóa phiên khác. (b) an toàn hơn nhưng hai bề mặt khác luật. (c) đảo quyết định 2026-11-25 | 4 |
| Q11 | Tab **Việc của tôi** là tab mặc định của người không phải ADMIN? | **(a) Có, mặc định; vẫn nhớ tab đã chọn** · (b) Không, "Theo nhóm" vẫn mặc định | (a): sau U2 việc của họ là danh sách ảnh, không còn là nhóm | 3 |
| Q12 | Thứ tự **Làm ảnh tiếp theo**? | **(a) Bị trả về → Bản nháp → Chưa làm, trong mỗi mức theo tên** · (b) Giữ theo tên ảnh như hiện nay | (a): ảnh bị trả về được sửa trước, vòng duyệt ngắn hơn. Đổi thứ tự là đổi hành vi nên cần duyệt | 3 |
| Q13 | REVIEWER có được chọn làm **Người làm** không? | **(a) Có, hiện ở nhóm riêng "Người duyệt" trong danh sách chọn** · (b) Chỉ ANNOTATOR | (a): không cấm điều người dùng chưa cấm; tách nhóm để tránh chọn nhầm (critique: "reviewers in picker") | 3 |
| Q14 | Thẻ ảnh của ADMIN: khi **Người label khác Người làm**, có hiện cả hai không? | **(a) Có, dòng phụ "Người làm: An" khi khác** · (b) Chỉ Người label theo U1; Người làm xem ở bảng | (a): ADMIN thấy ngay ảnh do người khác sửa. Không đổi U1 cho người không phải ADMIN | 3 |
| Q15 | **Tự duyệt** (Người làm tự Đạt ảnh của mình) có cần đánh dấu không? | **(a) Đánh dấu "tự duyệt" ở cột Người duyệt của bảng ADMIN, không chặn** · (b) Không đánh dấu | (a): giữ U4 (không cấm), nhưng ADMIN nhìn thấy được. Dữ liệu đã có trong `review_events` | 3 |

### Quyết định của agent (chưa xác nhận; ghi đúng nhãn này khi cài đặt)

| # | Quyết định | Lý do |
| --- | --- | --- |
| AD-A1 | Lựa chọn giữ qua trang và qua đổi bộ lọc trong cùng nhóm/tab; xóa khi đổi dự án/nhóm/tab | Critique F9: mất lựa chọn khi sang trang. Đổi bộ lọc để gom thêm ảnh là thao tác tự nhiên |
| AD-A2 | Shift chọn khoảng chỉ trong trang hiện tại | Trang khác chưa tải nên không biết thứ tự |
| AD-A3 | Giới hạn 20 000 ảnh mỗi lần giao hàng loạt | Giữ transaction và câu `INSERT` theo lô 200 trong thời gian request của Vercel |
| AD-B1 | `review_events.via` chỉ để thống kê, không dùng cho quyền | Header client không đáng tin |
| AD-B2 | "Bị trả về" là cờ suy ra (`DRAFT` + bản ghi mới nhất `REJECT`), không phải trạng thái thứ 5 | Export, tiến độ, số đếm, ZIP đều dựa trên 4 trạng thái |
| AD-M1 | M0 giữ hàng `assignments` sớm nhất; M1 giữ phân công riêng có sẵn | Khớp đúng thứ người dùng đang thấy (`ORDER BY created_at LIMIT 1`) và luật "Làm ảnh tiếp theo" từ 2026-11-24 |
