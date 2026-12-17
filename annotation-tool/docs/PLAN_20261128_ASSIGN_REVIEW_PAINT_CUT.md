# Kế hoạch 2026-11-28: phân công hiển thị rõ, nút Review từng ảnh, tab lọc toàn dự án, Paint (−) cắt bằng đường

Trạng thái: **kế hoạch**. Phase 1–2 (Agent A) **đã cài đặt 2026-12-01**, chưa commit (xem CHANGELOG 2026-12-01); Phase 0, 3 do Agent B. Viết sau khi rà soát code và hỏi người dùng (2026-11-28). Agent thực thi đọc hết tài liệu này, rồi làm theo thứ tự §5. Mọi quyết định của người dùng nằm ở §1; quyết định của agent (chưa xác nhận) nằm ở §2 và phải được ghi đúng nhãn đó trong tài liệu khi cài đặt.

Đọc trước (bắt buộc, theo `CLAUDE.md`): `AGENT_GUIDE.md`, `ENGINEERING_POLICY.md`, `EDITOR_PIPELINE.md` (Hợp đồng vẽ polygon, Hợp đồng Paint, Magnet), `REVIEW_AND_ASSIGNMENT.md`, `GROUPS_AND_IMPORT.md`, `EDITOR_RENDERING.md` §6 (trước khi sửa canvas).

Baseline phải tái lập trước khi sửa (CLAUDE.md, 2026-11-25): 392 test / 39 file, typecheck + lint sạch, build qua, `canvas-browser-check` 83/84 (ô đỏ duy nhất: "a second cut joining the pending one separates the mask", guard 500 ms).

Số dòng trong tài liệu này đúng tại 2026-11-28 (commit `927ee87`); Grep lại trước khi sửa.

---

## 1. Quyết định của người dùng (xác nhận 2026-11-28)

| # | Quyết định | Câu gốc / lựa chọn |
| --- | --- | --- |
| D1 | **Giữ quyền CỘNG DỒN** (giao nhóm ∨ giao riêng ảnh). Không đổi `access-service.ts`. Chỉ sửa **hiển thị**: giao theo ảnh thì tên người làm hiện **ở mức ảnh**; bỏ giao nhóm thì thẻ nhóm **không được trống** nếu vẫn còn ảnh giao riêng. | Chọn "Giữ cộng dồn, sửa hiển thị". "Nếu assign theo frame thì tôi muốn thấy tên người label được hiển thị theo mức frame." |
| D2 | **Nút Review trên từng thẻ ảnh** ở Home: chỉ để xem/duyệt, **không đổi trạng thái**. Ảnh Hoàn thành vẫn Hoàn thành. Ảnh Cần review: duyệt xong thì bấm Đạt → Hoàn thành. | "THÊM NÚT REVIEW CHO TỪNG CARD … status KHÔNG CHUYỂN VỀ LẠI THÀNH CHỈNH SỬA NỮA" |
| D3 | **Tab lọc "Cần review" / "Hoàn thành" ở Home, toàn dự án** (xuyên mọi nhóm có quyền xem). Không chọn: lọc ở sidebar editor, lọc theo người làm. | Chọn "Home, toàn dự án". |
| D4 | **Paint (−) vẫn là một chế độ.** Đường **mở** (không bao diện tích), **bao nhiêu điểm cũng được** = **CẮT**. Hình **khép kín** (có diện tích) = **TRỪ**. | "khi nó là đường (không có bao lồi) thì là cắt (dù bao nhiêu điểm) … khi tạo thành 1 đồ thị liên thông thì là trừ, vì lúc đó mới ra cái hình có area để trừ. Còn line nó đâu có area" |
| D5 | **Điểm đầu của bản nháp Paint (−) bắt buộc nằm trên biên mask.** Nhấp gần biên thì tự hít lên biên **kể cả khi nút nam châm tắt**. Nhấp xa biên thì bị từ chối kèm hướng dẫn. Người dùng đã thấy hệ quả trong câu hỏi: không còn vẽ được polygon trừ nằm trọn giữa mask (tạo lỗ) bằng Paint (−). | Chọn "Bắt buộc điểm đầu trên biên". "tự động bật magnet vào biên, nghĩa là sẽ luôn bắt đầu trên biên" |
| D6 | **Chỉ tách khi đường bám biên**: đường nối được hai điểm trên biên (đi qua phần trong mask) thì tách. Đường dừng giữa mask thì chưa tách (giữ cơ chế đường chờ hiện có). | "cho phép user vẽ line, rồi sẽ có phải tách hay không (chỉ tách khi nó bám vào biên)" |
| D7 | **Hướng dẫn ở đầu sidebar phải, màu highlight khác biệt**: yêu cầu điểm đầu trên biên, và điểm cuối (hoặc ít nhất một điểm) trên biên để tách. | "có một hướng dẫn ở phía bên tab sidebar bên phải, ở trên, có màu highlight khác biệt" |
| D8 | **Mảnh tách nhận label mới.** Mọi thao tác Paint (−) làm một mask vỡ thành nhiều mảnh rời (đường cắt **và** polygon trừ): mảnh lớn nhất giữ id + label, các mảnh khác nhận id mới + **label mới cùng loại** (số kế tiếp, `r1` → `r7`). | Chọn "Label mới" và "Cả hai trường hợp". Tin nhắn thêm: "trường hợp trừ, cũng có thể mask bị trừ được tách thành nhiều mảnh, nên vẫn apply id mới (hoặc logic tách mask như thông thường)" |

Thay cho quy ước cũ (phải sửa tài liệu khi cài đặt):

- `EDITOR_PIPELINE.md` Hợp đồng Paint: "bản nháp có ĐÚNG 2 điểm thì … chia mask" → theo D4.
- Cùng file: "mảnh còn lại là mask riêng cùng nhãn" và "nhãn/meta giữ nguyên" → theo D8.
- Cùng file, Magnet: "Nút này tắt MỌI hít tự động" → thêm ngoại lệ D5 cho điểm đầu Paint (−).
- `REVIEW_AND_ASSIGNMENT.md` §1, giả định "phân công theo ảnh cộng thêm": nay là **người dùng xác nhận** (D1).

## 2. Quyết định của agent (chưa xác nhận; ghi đúng nhãn này khi cài đặt)

| # | Quyết định | Lý do |
| --- | --- | --- |
| AD1 | "Khép kín" = **nhấp đúp lên ĐIỂM ĐẦU** khi có ≥ 3 điểm, hoặc nút **Khép kín & trừ**. Mọi cách kết thúc khác (nhấp đúp điểm cuối, nhấp đúp chỗ mới, Enter, nút **Cắt theo đường**) = đường mở. 2 điểm luôn là đường mở. | Quay về điểm đầu là cách duy nhất người dùng "tạo vòng" có chủ đích. Enter giữ nghĩa "kết thúc như đang vẽ". |
| AD2 | **Chỉ ở Paint (−)**: nhấp đúp ở chỗ trống chấm điểm cuối **và** kết thúc đường mở. P và Paint (+) giữ hợp đồng 2026-11-17 (nhấp đúp chỗ trống chỉ chấm điểm). | Lỗi "không complete được line": "nhấp điểm đầu, nhấp đúp điểm cuối" là thao tác tự nhiên của đường, hiện không bao giờ cắt (§3.3, C3). |
| AD3 | Đường mở **tự cắt chính nó** thì từ chối: "Đường cắt tự giao nhau. Vẽ lại, hoặc khép về điểm đầu để trừ." | Đường tự giao tạo vòng kín bên trong (có diện tích), mâu thuẫn với D4. |
| AD4 | **Người dùng duyệt 2026-12-01, đã cài đặt (Agent C).** Ban đầu là đề xuất chờ duyệt sau Phase 0: đường đi xuyên nhiều mask chạm nhau thì tách **mọi** mask không khóa mà nó nối được hai biên (thay cho "một mask đích" hiện tại). Nếu có mask đang chọn nằm trong số đó thì chỉ tách các mask đang chọn. | Prelabel thật: cả quả là ~130 mảnh chạm nhau, nên một đường thường đi qua 2–3 mảnh. Hiện chỉ một mảnh bị tách, nên người dùng có thể thấy "không cắt được". Đây là đổi luật 2026-11-16 (test `mask-cut.test.ts:79`), nên cần duyệt. |
| AD5 | Label không thuộc `r*`/`w*` (legacy/khác): mảnh mới **giữ nguyên label** (không suy ra được loại). | Không bịa loại. Giữ được các test hiện dùng label `A`/`D`. |
| AD6 | Mảnh mới bỏ khóa định danh instance trong `meta` (`mainGroupId`, `wartId`), giữ `semantic`, đặt `source: 'human'`. | Label mới mà vẫn mang `wartId` cũ thì hai instance trùng định danh. |
| AD7 | Nút Review hiện trên **mọi** thẻ có `assetState !== 'ERROR'` và mở `/review/:id`. Nút "Duyệt" cũ (chỉ cho `REVIEW`) gộp vào nút này. | Trang `/review` không xin khóa, không lưu, nên bảo đảm D2 bằng cấu trúc, không cần thêm luật. |
| AD8 | Thêm tham số `grouped=1` cho `GET /api/projects/:id/files` (`df.group_id IS NOT NULL`) để danh sách tab toàn dự án khớp số đếm cộng từ các nhóm. | Ảnh chưa phân nhóm (chỉ ADMIN thấy) không có trong số đếm nhóm. Thiếu tham số này thì số trên tab lệch số ảnh trong danh sách. |
| AD9 | Hướng dẫn D7 dùng tông **hổ phách** (bảng Warning). Đây là điểm nhấn duy nhất của sidebar. *Chỉnh 2026-11-30 (coordinator):* nền tint `rgba(247,144,9,.12)` + viền **1 px đủ 4 cạnh** `rgba(247,144,9,.55)`, bo góc như ô sidebar; **không** dùng viền trái dày. Sidebar editor thực tế nền **sáng** (không tối như đoạn trên giả định) nên tiêu đề dùng hổ phách đậm `#B54708`. | Style guide chỉ dành tím (Primary) cho trạng thái chọn/tab, nên tím không thể dùng làm "highlight khác biệt". |

---

## 3. Kết quả rà soát (code và logic)

### 3.1 Phân công: hai nguồn dữ liệu, hai nơi hiển thị, không gộp lại

Mô hình hiện tại (đúng như D1, không đổi):

```mermaid
flowchart LR
  U[Người dùng không phải ADMIN] -->|group_assignments| G[Mọi ảnh của nhóm]
  U -->|assignments, ≤1 người/ảnh| F[Ảnh được giao riêng]
  G --> V[Thấy ảnh = G ∪ F]
  F --> V
```

| # | Phát hiện | Vị trí | Hệ quả người dùng thấy |
| --- | --- | --- | --- |
| A1 | Thẻ nhóm chỉ đọc `group_assignments` (`FileGroupSummary.assignees`) | `group-service.ts:29-82` (truy vấn `assignees`), `dashboard.tsx:666-679` (`AssigneeList`), `:697`, `:525` | Bỏ giao nhóm cho An trong khi An còn 5 ảnh giao riêng → thẻ nhóm ghi **"Chưa giao cho ai"**. Đây là hiện tượng "nó sẽ trống" người dùng gặp. |
| A2 | Thẻ ảnh chỉ đọc `assignments` (`FileListItem.assignment`) | `dashboard.tsx:726-728` | Ảnh chỉ được giao qua nhóm vẫn ghi **"Chưa giao riêng"**, không hiện tên người làm. Admin không thấy phân công nhóm ở mức ảnh. |
| A3 | Giao cả nhóm cho An, rồi giao riêng 8582_07 cho Bình: **An vẫn thấy và mở được 8582_07** (cộng dồn). "Làm ảnh tiếp theo"/Done & Next của An bỏ qua ảnh này (`assignedTo=next`) | `access-service.ts` `FILE_ACCESS_SQL`, `projects/[projectId]/files/route.ts` (nhánh `assignedTo === 'next'`) | Đúng D1, nhưng UI không giải thích. Admin không biết An còn thấy ảnh. |
| A4 | Câu trong hộp thoại phân công nhóm sai: "Người được chọn chỉ thấy và làm các ảnh của nhóm này" | `group-assign-dialog.tsx` (header) | Thực tế họ còn thấy ảnh giao riêng ở nhóm khác. Bỏ giao nhóm cũng không gỡ ảnh giao riêng. |
| A5 | Từ ngữ lẫn lộn: "Phụ trách", "Giao riêng cho", "Giao ảnh", "Bỏ giao", "Bỏ giao riêng", "Phân công", "Chưa giao riêng" | `dashboard.tsx`, `file-assign-bar.tsx` | Một hành động mang nhiều tên, nên khó đoán. |
| A6 | Giao riêng xong chỉ tải lại danh sách ảnh (`assignmentRevision`), không tải lại nhóm | `dashboard.tsx:338-356` | Sau khi thêm trường đếm ảnh giao riêng ở thẻ nhóm (§4.1), số đếm sẽ cũ nếu không gọi `loadGroups(true)`. |
| A7 | (Nhỏ, giữ) Nhánh giao riêng yêu cầu `df.group_id IS NOT NULL`: ảnh bị đưa ra khỏi nhóm thì phân công riêng tự mất hiệu lực | `access-service.ts` | Ghi vào tài liệu, không sửa. |

Backend phân công **không có lỗi logic** so với thiết kế cộng dồn. Vấn đề nằm ở chỗ backend không trả đủ dữ liệu để vẽ thẻ nhóm (A1) và frontend không gộp hai nguồn khi vẽ (A2).

### 3.2 Trạng thái, Review, tab lọc

| # | Phát hiện | Vị trí | Hệ quả |
| --- | --- | --- | --- |
| B1 | Thẻ ảnh chỉ có nút "Duyệt" khi trạng thái là `REVIEW`. Ảnh Hoàn thành/Bản nháp chỉ có "Chỉnh sửa lại"/"Tiếp tục" → mở editor, xin khóa | `dashboard.tsx:722-724`, `:751-752` | Muốn "chỉ xem" ảnh Hoàn thành thì phải vào editor. |
| B2 | `saveDraft` **luôn** đặt `DRAFT`, kể cả khi nội dung không đổi | `annotation-service.ts:79-88` | Mọi lần lưu từ editor hạ ảnh Hoàn thành/Cần review về Bản nháp. |
| B3 | Đường lưu ngầm: trên annotation chỉ có raster, chọn V/P/B gọi `beginPolygonEdit` → worker vector hóa → `notifyChange('MODIFIED', polygons)` → cờ bẩn → lần đổi tab/đổi file/ẩn trang kế tiếp sẽ lưu → `DRAFT`, dù người dùng chỉ xem | `editor-workspace.tsx:777`, `editor-canvas.tsx:3167-3180`, `:1784` | **Có thể** là nguyên nhân "status chuyển về chỉnh sửa". Chưa tái hiện trên trình duyệt. D2 giải quyết bằng `/review` (không có editor nên không có lưu), không sửa save policy ở đây (§7). |
| B4 | Trang `/review/:id` đã chỉ xem cho mọi trạng thái (không khóa, không IndexedDB, không lưu). Kết luận chỉ bật khi `REVIEW` | `review-workspace.tsx` (`canDecide`) | Dùng lại được ngay cho D2. |
| B5 | Tab lọc Cần review/Hoàn thành **đã có trong từng nhóm**. Chưa có danh sách xuyên nhóm | `dashboard.tsx:40-48`, `:551-561`; `loadFiles` trả rỗng khi không có `groupId` và không tìm kiếm (`:182`) | Người duyệt phải mở từng nhóm. D3 thêm danh sách xuyên nhóm. |

### 3.3 Paint (−): logic dùng chung bị chồng chéo

P, Paint (+) và Paint (−) dùng chung bản nháp (`draftRef`), đếm nhấp đúp (`draftTouchRef`), neo (`autoSnapTarget`), `completePolygon` và cách vẽ bản nháp. Trường hợp riêng "đường cắt 2 điểm" được vá rải rác ở 4 chỗ, mỗi chỗ tự kiểm `draft.length === 2`.

| # | Phát hiện | Vị trí | Vì sao người dùng "không vẽ được line" |
| --- | --- | --- | --- |
| C1 | Bản nháp có 2 điểm + điểm rê chuột = 3 đỉnh → vẽ **tam giác đỏ tô kín** | `editor-canvas.tsx:637-649` (`preview.length >= 3`) | Đường cắt luôn trông như polygon. **Đã xác nhận bằng đọc code.** |
| C2 | Phân loại theo **số điểm** (2 = cắt, ≥ 3 = trừ) | `editor-canvas.tsx:2062` (`cutLine`), `polygon-paint.ts:144` | Đường gấp khúc ≥ 3 điểm không thể là đường cắt. Trái D4. |
| C3 | "Nhấp điểm đầu, nhấp đúp điểm cuối" không cắt: cú nhấp tạo điểm không tính là trúng, nên cú thứ hai chỉ đếm 1 | `editor-canvas.tsx:2342-2357`, hợp đồng 2026-11-17 | Phải nhấp đúp thêm lần nữa lên điểm cuối. Người dùng không biết nên tưởng hỏng. **Đã xác nhận** (kiểm "double-click on a NEW spot only places the point" trong `canvas-browser-check.mjs`). |
| C4 | Neo điểm phụ thuộc nút nam châm | `editor-canvas.tsx:2086-2088` | Tắt nam châm thì điểm đầu không lên biên. Đường dừng trong mask thành đường chờ, không tách. |
| C5 | Chỉ **một** mask đích (đang chọn, không thì mask có phần đường nằm trong dài nhất) | `mask-cut.ts:208-219` | Trên prelabel thật (mosaic mảnh chạm nhau) đường qua 2–3 mảnh chỉ tách 1. **Giả thuyết**, đo ở Phase 0 (→ AD4). |
| C6 | Đường cắt dùng vòng gốc (`pointInMask`, `splitPolygonWithCut` đòi đúng 2 giao điểm), còn polygon trừ dùng `maskClipGeometry` (đã sửa mask tự chạm) | `mask-cut.ts:54-76, 245`; `polygon-geometry.ts:662-669` | ~26 % polygon prelabel tự chạm (đo 2026-11-13). Đường cắt qua chúng có thể báo "phải đi qua biên đúng 2 lần (hiện có N)" hoặc "Hai giao điểm nằm trên cùng một cạnh". **Giả thuyết**, đo ở Phase 0. |
| C7 | Guard 500 ms sau khi hoàn tất nuốt cú nhấp đầu của đường mới tại cùng chỗ | `editor-canvas.tsx:2334-2338` | Ô đỏ duy nhất của `canvas-browser-check` từ 2026-11-24. Vẫn chờ người dùng quyết (§7). |
| C8 | Mảnh tách giữ label gốc | `polygon-paint.ts:208`, `polygon-geometry.ts:701` (qua `mask-cut.ts:276`) | Trái D8. |
| C9 | Lõi cắt chỉ nhận một đoạn 2 điểm (`CutSegment`), nhưng đồ thị (`buildGraph`) đã xử lý nhiều đoạn + giao điểm | `mask-cut.ts:116-166, 202` | Mở rộng sang đường gấp khúc chỉ cần đưa các đoạn liên tiếp vào cùng đồ thị. |
| C10 | Đường chạm lỗ bị từ chối | `mask-cut.ts:230-232` | Giới hạn cũ, giữ nguyên, báo rõ. |

---

## 4. Thiết kế đích

### 4.1 Phân công: một quy tắc hiển thị "Người làm"

**Quy tắc (thuần, một chỗ: `src/lib/assignment-display.ts`, không import server):**

| Người xem | Giao riêng ảnh | Giao nhóm | Dòng chính | Dòng phụ |
| --- | --- | --- | --- | --- |
| ADMIN | Bình | An | chip **Giao riêng** · Bình | Cả nhóm: An (vẫn thấy ảnh) |
| ADMIN | — | An, Chi | chip **Cả nhóm** · An, Chi | — |
| ADMIN | — | — | chip **Chưa có người làm** | — |
| Người khác | chính mình | (bất kỳ) | Giao riêng cho bạn | — |
| Người khác | Bình | (thấy qua nhóm) | Giao riêng cho Bình | Không nằm trong "Làm ảnh tiếp theo" của bạn |
| Người khác | — | (thấy qua nhóm) | (không hiện) | — |

Quá 3 tên thì rút gọn "An, Chi, Dũng +2".

**Thẻ nhóm (ADMIN):**

- Hai dòng: "Cả nhóm: An, Chi" (hoặc "Cả nhóm: chưa giao") và "Giao riêng: Bình · 3 ảnh, Dũng · 1 ảnh".
- Chỉ khi cả hai đều rỗng mới ghi "Chưa giao cho ai".

**Wireframe (giữ token và component hiện có, chỉ thay phần phân công):**

```text
┌ Thẻ nhóm 8582 ────────────────────────┐   ┌ Thẻ ảnh 8582_07 ─────────────────┐
│ 8582                        24 ảnh    │   │ [ảnh thumbnail]              [☐] │
│ ▓▓▓▓▓▓▓░░░░  (tiến độ)                │   │ 8582_07              CẦN REVIEW  │
│ Chưa làm 10 · Nháp 6 · Review 4 · …   │   │ Đã hoàn tất gán nhãn, chờ duyệt  │
│ Cả nhóm   An, Chi                     │   │ (Giao riêng) Bình  [Bỏ giao riêng]│
│ Giao riêng Bình · 3 ảnh · Dũng · 1 ảnh│   │ Cả nhóm: An                      │
│ [Mở nhóm]  [Phân công nhóm]           │   │ [Review] [Chỉnh sửa lại] [Version]│
└───────────────────────────────────────┘   └──────────────────────────────────┘
```

Chip (chữ thường, không viết hoa toàn bộ; tái dùng bảng màu style guide):

| Chip | Nền | Chữ |
| --- | --- | --- |
| Giao riêng | `#EEE9FF` (Primary/100) | `#6D4EF2` |
| Cả nhóm | `#F1F3F7` (Gray/100) | `#344054` |
| Chưa có người làm | `#FFFAEB` (Warning/50) | `#B54708` |

**Từ ngữ thống nhất** (một hành động, một tên):

| Hiện tại | Đổi thành |
| --- | --- |
| "Phụ trách: X" / "Chưa giao riêng" | chip "Giao riêng · X" / "Cả nhóm · …" / "Chưa có người làm" |
| Nút "Phân công" (nhóm) | **Phân công nhóm** |
| Thanh "Phân công ảnh", nút "Giao ảnh" | **Giao riêng ảnh**, nút **Giao riêng** |
| "Bỏ giao" (trên thẻ) và "Bỏ giao riêng" (thanh) | **Bỏ giao riêng** ở cả hai chỗ |

**Câu giải thích (ngắn, đặt đúng chỗ):**

- Thanh giao riêng: "Ảnh giao riêng vẫn hiện với người được giao cả nhóm, nhưng không còn nằm trong Làm ảnh tiếp theo của họ."
- Hộp thoại phân công nhóm:
  - thay header thành "Người được chọn thấy mọi ảnh của nhóm này.";
  - nếu nhóm có ảnh giao riêng thì thêm "N ảnh đang giao riêng (Bình · 3, Dũng · 1) giữ nguyên. Bỏ ai khỏi nhóm thì họ vẫn giữ ảnh được giao riêng."

**Backend (thêm, không đổi schema, không đổi quyền):**

- `src/types/index.ts`: `FileGroupSummary.frameAssignees?: Array<{ userId: string; displayName: string; files: number }>`. Trường tùy chọn, tương thích ngược.
- `group-service.listGroups`: thêm truy vấn thứ 5 vào `Promise.all`. Chỉ ADMIN có dữ liệu, người khác nhận `[]` như `assignees`.

  ```sql
  SELECT df.group_id, u.id AS user_id, u.display_name, COUNT(*) AS files
  FROM assignments a
  JOIN dataset_files df ON df.id = a.dataset_file_id
  JOIN datasets d ON d.id = df.dataset_id
  JOIN users u ON u.id = a.user_id
  WHERE d.project_id = ? AND df.group_id IS NOT NULL AND ${ADMIN_ACCESS_SQL}
  GROUP BY df.group_id, u.id, u.display_name
  ORDER BY u.display_name
  ```

- Thẻ ảnh không cần đổi API: frontend lấy người được giao cả nhóm từ state `groups` theo `file.group.id`. Kết quả tìm kiếm xuyên nhóm và tab toàn dự án cũng dùng được, vì `groups` đã tải.

### 4.2 Nút Review + tab toàn dự án

**Nút trên thẻ ảnh** (AD7): `[Review] [Tiếp tục | Bắt đầu | Chỉnh sửa lại | Sửa tại đây | Chỉ xem] [Xem / xóa version (ADMIN)]`.

- Review là nút chính khi ảnh `REVIEW`, nút ghost ở các trạng thái khác. Link `/review/:id`.
- "Chỉnh sửa lại" trên ảnh Hoàn thành/Cần review có `title`: "Sửa và lưu sẽ đưa ảnh về Bản nháp."

**Trang `/review/:id` theo trạng thái** (`review-workspace.tsx`, không đổi luật server):

| Trạng thái | Kết luận | Câu ở panel |
| --- | --- | --- |
| Cần review | **Đạt** → Hoàn thành, **Cần sửa** → Bản nháp (như cũ) | như cũ |
| Hoàn thành | ẩn hai nút | "Ảnh đã Hoàn thành. Xem ở đây không đổi trạng thái." |
| Bản nháp / Chưa làm | ẩn hai nút | "Ảnh chưa gửi duyệt. Chỉ xem." |

Bảo đảm D2 bằng cấu trúc: trang không gọi lock, heartbeat, annotation hay mask.

**Tab toàn dự án** (D3): trên trang tổng quan nhóm (khi chưa mở nhóm và không tìm kiếm).

```text
Nhóm ảnh trong dự án                              [Tìm ảnh trong mọi nhóm…]
( Theo nhóm )  ( Cần review 12 )  ( Hoàn thành 40 )
───────────────────────────────────────────────────────────────────────────
Theo nhóm      → lưới thẻ nhóm như hiện tại
Cần review     → lưới thẻ ảnh xuyên nhóm (mỗi thẻ ghi "Nhóm 8582"), phân trang 20
Hoàn thành     → như trên
```

- Số trên tab = tổng `review` / `done` của các nhóm đã tải.
- Danh sách gọi `GET /files?annotationState=REVIEW|DONE&grouped=1&page=…` (AD8), áp `FILE_ACCESS_SQL` như mọi truy vấn.
- Tìm kiếm trong tab giữ bộ lọc trạng thái.
- Nhớ tab theo dự án bằng `localStorage` khóa `last-overview:<projectId>` (như `last-group-id`), để quay về từ `/review` đúng chỗ.
- Logic tạo query tách ra `src/lib/home-filters.ts` (`fileQueryParams({ groupId, filter, overview, page, search })`), dùng cho cả lọc trong nhóm lẫn tab toàn dự án, để unit test được.

### 4.3 Paint (−): định nghĩa, cơ chế, kiến trúc, luồng thao tác

**Định nghĩa** (theo lời người dùng):

- **Đường cắt (line)**: chuỗi điểm **mở**, ≥ 2 điểm, không bao diện tích.
- **Polygon trừ**: chuỗi điểm **khép về điểm đầu**, ≥ 3 điểm, có diện tích.
- **Bám biên**: điểm nằm trên biên (vòng ngoài hoặc lỗ) của một mask không khóa. Nhấp trong 14 px màn hình thì được chiếu lên biên.
- **Tách**: một mask thành ≥ 2 mask rời. Mảnh lớn nhất giữ id + label; mỗi mảnh khác nhận id mới + label mới cùng loại (D8, AD5, AD6).

**Luồng thao tác:**

```mermaid
stateDiagram-v2
  [*] --> Trong: chọn Paint (−)
  Trong --> TuChoi: nhấp xa biên (> 14 px)
  TuChoi --> Trong: báo + hướng dẫn đỏ ✗
  Trong --> DangVe: nhấp gần biên → điểm đầu hít lên biên (bỏ qua nút nam châm, D5)
  DangVe --> DangVe: nhấp chấm điểm (neo theo nút nam châm như cũ); Ctrl+Z; chuột phải xóa điểm; Shift tự hoàn thiện
  DangVe --> Cat: nhấp đúp điểm cuối / nhấp đúp chỗ mới (AD2) / Enter / nút Cắt theo đường
  DangVe --> Tru: ≥3 điểm và nhấp đúp ĐIỂM ĐẦU / nút Khép kín & trừ (AD1)
  Cat --> Trong: tách mask (D6, D8) hoặc giữ đường chờ (đầu cuối chưa tới biên)
  Tru --> Trong: trừ diện tích; mảnh vỡ nhận label mới (D8)
  DangVe --> Trong: Esc
```

**Hiển thị bản nháp** (sửa C1):

- Đường mở: nét đỏ đứt `#F04438` (`ERASE_COLOR` sẵn có), dày 2 px, **không tô**, không vẽ cạnh khép. Có đoạn "dây chun" tới con trỏ.
- Chỉ khi có ≥ 3 điểm và con trỏ nằm trong tầm trúng (14 px) của **điểm đầu**: xem trước vòng khép, tô đỏ như hiện nay ("sẽ trừ").
- Điểm đầu đã bám biên: vẽ vòng tròn rỗng quanh điểm đầu để người dùng biết chỗ nhấp đúp sẽ khép vòng.

```text
Đường mở (cắt):              Rê về điểm đầu (trừ):
   ┌──────────────┐             ┌──────────────┐
 ◎-│- -●- - -●- - │-→ con trỏ ◎═│══●═══●       │
   │    mask      │           ║░│░░░░░░║      │
   └──────────────┘           ╚═│══════╝      │
                                └──────────────┘
```

**Hướng dẫn ở đầu sidebar phải** (D7, AD9): component mới `src/components/paint-subtract-hint.tsx`, hiện khi `tool === 'brush' && paintMode === 'subtract'` ở tab Gán nhãn, đặt **trên cùng** sidebar phải, trên `object-section`.

```text
┃ Paint (−): cắt hoặc trừ                               (viền trái hổ phách)
┃ ✓ Điểm đầu trên biên mask
┃ ○ Điểm cuối trên biên để tách     ← ✓ khi điểm cuối đang bám biên
┃ Đường mở = cắt · khép về điểm đầu = trừ
┃ [Cắt theo đường]  [Khép kín & trừ]
```

- Màu: nền `rgba(247,144,9,.12)`, viền trái 3 px `#F79009`, tiêu đề `#FDB022`.
- Dấu: ✓ `#12B76A`, ✗ `#F04438`, ○ `#98A2B3`.
- Chữ thường, không viết hoa toàn bộ, không thêm eyebrow.
- Đây là điểm nhấn duy nhất của sidebar; các phần khác giữ nguyên.
- Hai nút thay cho nút "Áp dụng: trừ khỏi mask" (`editor-workspace.tsx:1145`). **Cắt theo đường** bật khi ≥ 2 điểm. **Khép kín & trừ** bật khi ≥ 3 điểm.
- Bị từ chối điểm đầu: dòng đầu đổi thành ✗ đỏ, kèm "Nhấp sát biên của một mask không khóa."
- Câu gợi ý theo công cụ ở `editor-workspace.tsx:1132` sửa theo luật mới. Bảng phím tắt thêm "Nhấp đúp điểm đầu: khép & trừ (Paint −)".

**Kiến trúc (tách logic, hàm thuần trước, canvas chỉ gọi):**

```mermaid
flowchart TB
  subgraph canvas[editor-canvas.tsx — chỉ điều phối]
    PD[onPointerDown: điểm đầu Paint − / nhấp đúp] --> CP[completePolygon closed?]
    EN[Enter] --> CP
    RD[renderDraft] --> INFO
    CP --> CPD[commitPaintDraft draft, closed]
  end
  subgraph lib[src/lib — hàm thuần, có test]
    PS[paint-subtract.ts<br/>subtractStartTarget · describeSubtractDraft · isOpenPolylineSelfCrossing]
    PP[polygon-paint.ts<br/>applyPolygonPaint ring, mode, closed]
    MC[mask-cut.ts<br/>applyPolylineCut · applyLineCut wrapper]
    PL[polygon-labels.ts<br/>createSplitLabelAllocator]
  end
  PD --> PS
  RD --> PS
  CPD --> PP
  PP -->|subtract, mở| MC
  PP -->|subtract, khép| SUB[subtract]
  MC --> PL
  SUB --> PL
  INFO[onDraftInfo?: PaintDraftInfo] --> HINT[paint-subtract-hint.tsx]
```

| Module | Thay đổi |
| --- | --- |
| `src/lib/paint-subtract.ts` (mới) | `subtractStartTarget(polygons, point, tolerance)`: như `findAnchorTarget` nhưng chỉ mask không khóa, **không** phụ thuộc nam châm. `describeSubtractDraft(polygons, draft, hover, tolerance)` → `{ points, startOnBoundary, endOnBoundary, closingHover }`. `isOpenPolylineSelfCrossing(points)` (chỉ xét các đoạn không kề nhau). |
| `src/lib/mask-cut.ts` | Thêm `applyPolylineCut(polygons, line: CutPoint[], options)`: các đoạn liên tiếp vào cùng `buildGraph`; chỉ `settleEndpoint` cho **điểm đầu và điểm cuối**; từ chối khi tự giao (AD3). `applyLineCut(polygons, segment, options)` thành wrapper gọi `[a, b]`, nên test cũ giữ nguyên. Mảnh mới đi qua bộ cấp label (D8). Nhiều mask đích (AD4) chỉ làm sau khi được duyệt. Mask tự chạm (C6) chỉ làm khi Phase 0 chứng minh: dùng hình học đã sửa (`maskClipGeometry` + `restoreSourceVertices`, như `toShapes` trong `polygon-paint.ts`). Phức tạp quá thì dừng và báo. |
| `src/lib/polygon-paint.ts` | `PaintOptions.closed?: boolean`. Khi `mode === 'subtract'`: `closed === false` → cắt đường gấp khúc (≥ 2 điểm); `closed === true` → trừ (≥ 3 điểm, 2 điểm báo "Cần ít nhất 3 điểm để khép kín"); `undefined` → luật cũ (2 = cắt, ≥ 3 = trừ), chỉ để giữ test cũ. Canvas **luôn** truyền tường minh. Trong `subtract()`, mảnh không lớn nhất nhận label mới (D8). |
| `src/lib/polygon-labels.ts` | `createSplitLabelAllocator(polygons)` → `next(label)`: cùng loại `r`/`w`, số lớn hơn mọi số đang có **và** mọi số đã cấp trong cùng thao tác. Label khác `r*`/`w*` trả nguyên (AD5). Kèm hàm bỏ `mainGroupId`/`wartId` khỏi `meta` của mảnh mới (AD6). |
| `editor-canvas.tsx` | Sửa tối thiểu bằng Edit chuỗi khớp chính xác (xem bẫy "script xóa 2.860 dòng" trong AGENT_GUIDE §8). (1) `onPointerDown`, nhánh `isDraftTool` (~`:2323-2411`): bản nháp Paint (−) rỗng → `subtractStartTarget`; không có thì báo lỗi, không chấm. (2) Nhấp đúp: Paint (−) trúng `draft[0]` khi ≥ 3 điểm → `completePolygon({ closed: true })`; trúng điểm khác → `{ closed: false }`. (3) AD2: ghi `draftLastAddedRef = { id, time }`; ở Paint (−), cú nhấp trúng **điểm vừa tạo** trong `DOUBLE_CLICK_MS` (và bản nháp ≥ 2 điểm) → kết thúc đường mở. Chuỗi 1-2-3: cú 3 bị guard `draftCompletedAtRef` nuốt như hiện nay. (4) `completePolygon(options?)`: bỏ `cutLine`, truyền `closed` vào `commitPaintDraft`. (5) Enter (`:3308`): Paint (−) → `{ closed: false }`. (6) `renderDraft` (`:629-655`): Paint (−) vẽ đường mở trừ khi `closingHover`. (7) Prop tùy chọn mới `onDraftInfo?(info)`, chỉ gọi khi giá trị **đổi** (không gọi mỗi pointer-move: invariant render). (8) `EditorCanvasHandle.completePolygon(options?)`, tham số tùy chọn nên tương thích ngược. |
| `editor-workspace.tsx` | Nhận `onDraftInfo` → state → `PaintSubtractHint`; hai nút; sửa câu gợi ý; bảng phím tắt. Không đụng save policy, khóa, tab Review. |
| `app/canvas-browser-check/page.tsx` | Hiện `onDraftInfo` (thuộc tính `data-*`) trong khối `position: fixed` riêng (AGENT_GUIDE §8: hàng nút trên cùng đã tràn 1280 px). Thêm nút "Cắt theo đường" / "Khép kín & trừ" vào khối đó. |

**Bất biến phải giữ (chạy lại kiểm cũ):**

- P và Paint (+): nhấp đúp lên bất kỳ điểm nào hoàn tất; nhấp đúp chỗ trống chỉ chấm điểm; Ctrl+Z gỡ từng điểm; chuột phải xóa điểm; Esc hủy.
- Nút nam châm vẫn tắt mọi hít tự động ở mọi công cụ khác, và ở các điểm **sau** điểm đầu của Paint (−).
- Shift tự hoàn thiện vẫn chạy trong Paint (−).
- Một thao tác cắt/trừ = một bước history; Ctrl+Z hoàn tác cả thao tác.
- Đường chờ không lưu, không vào undo (như cũ); Esc khi không có bản nháp thì bỏ đường chờ.
- Không `getImageData` trên lớp hiển thị. Không O(n²) trên mask vector hóa hàng chục nghìn đỉnh.
- Không đổi định dạng lưu, export, ZIP, Drive. Label mới là dữ liệu polygon bình thường.

---

## 5. Kế hoạch thực thi (theo pha)

Hai luồng độc lập, hai agent chạy song song được:

- **Agent A**: Phase 1 rồi Phase 2. Cả hai sửa `dashboard.tsx`, nên làm tuần tự trong một agent.
- **Agent B**: Phase 0 rồi Phase 3.
- Phase 4 (tài liệu, cổng) mỗi agent tự làm cho phần mình. `CHANGELOG.md` và `ARCHITECTURE.md` mỗi agent thêm mục riêng; gộp cẩn thận, không ghi đè mục của nhau.

### Phase 0: baseline và chẩn đoán đường cắt (Agent B, bắt buộc trước Phase 3)

1. `git status` (working tree có file chưa track của người dùng: không đụng). Chạy 4 cổng, rồi `canvas-browser-check` trên dev server cô lập (hướng dẫn ở đầu script; AGENT_GUIDE §8 về PGlite, `localhost`, `node --require`). Ghi số thật.
2. Đo trên **dữ liệu thật, chỉ đọc**. Script nháp nằm ngoài repo (scratchpad) hoặc file test tạm không commit:
   - nạp 2–3 prelabel trong `drive/prelabel-production` (ví dụ `DC3_01`, `8582_01`) bằng `parsePrelabelOperations`;
   - sinh ~200 đường ngẫu nhiên đi xuyên mask (hai đầu ngoài mask hoặc trên biên);
   - chạy `applyLineCut` hiện tại;
   - thống kê theo loại kết quả: `split` / `pending` / từng thông báo lỗi; số mask bị đường đi qua; số mask tự chạm (`ringSelfIntersects`).
3. Kết luận từng giả thuyết, kèm số liệu:
   - C5 (một đích): tỉ lệ đường đi qua ≥ 2 mask mà chỉ 1 mask được tách;
   - C6 (mask tự chạm): tỉ lệ lỗi "đúng 2 lần"/"cùng một cạnh";
   - C4 (nam châm tắt → đường chờ);
   - C1, C3 đã xác nhận bằng code.
4. Ghi kết quả vào mục "Kết quả Phase 0" cuối tài liệu này. **Dừng và hỏi người dùng** về AD4 (kèm số liệu) trước khi cài đặt nhiều đích.

### Phase 1: hiển thị phân công (Agent A; D1)

1. Test trước:
   - `src/lib/assignment-display.test.ts` cho bảng §4.1 (đủ 6 hàng, rút gọn "+N");
   - trong `file-assignment-service.test.ts`: `frameAssignees` đếm đúng cho ADMIN, `[]` cho người khác; bỏ giao nhóm thì `frameAssignees` vẫn còn.
2. Backend: `types` (trường tùy chọn), `group-service.listGroups` (truy vấn §4.1).
3. Frontend:
   - `assignment-display.ts`;
   - `dashboard.tsx`: `FileCard` nhận `groupAssignees` tra từ `groups`, `GroupCard` và hero nhóm dùng tóm tắt hai dòng, `saveAssignment` gọi thêm `loadGroups(true)`;
   - `file-assign-bar.tsx`, `group-assign-dialog.tsx`: từ ngữ + câu giải thích;
   - CSS chip trong `globals.css`, tái dùng biến có sẵn.
4. Tiêu chí chấp nhận (E2E cô lập, ADMIN + 2 người gán nhãn):
   - **S1**: giao nhóm 8582 cho An, giao riêng 8582_07 cho Bình.
     - Thẻ nhóm: "Cả nhóm: An", "Giao riêng: Bình · 1 ảnh".
     - Thẻ 07: chip Giao riêng · Bình, dòng phụ "Cả nhóm: An".
     - Thẻ 01: chip Cả nhóm · An.
   - **S2**: bỏ An khỏi nhóm.
     - Thẻ nhóm: "Cả nhóm: chưa giao", "Giao riêng: Bình · 1 ảnh" (không còn "Chưa giao cho ai").
     - Thẻ 01: "Chưa có người làm".
   - **S3**: An (giao lại nhóm) đăng nhập.
     - Thấy 07 với "Giao riêng cho Bình".
     - "Làm ảnh tiếp theo" bỏ qua 07.
   - Quyền không đổi: `group-access.test.ts`, `file-assignment-service.test.ts`, `review-service.test.ts` giữ nguyên kỳ vọng cũ.

### Phase 2: nút Review + tab toàn dự án (Agent A; D2, D3)

1. Test trước:
   - `src/lib/home-filters.test.ts`: query cho lọc trong nhóm như cũ (`TODO` → `UNSTARTED,DRAFT`, `LOCKED` → `lockState`) và cho tab toàn dự án;
   - test route `files` với `grouped=1` (PGlite, mẫu `group-access.test.ts`): bỏ ảnh chưa phân nhóm, vẫn áp quyền.
2. Route `projects/[projectId]/files/route.ts`: thêm `grouped=1` (AD8).
3. `dashboard.tsx`:
   - `FileCard`: nút Review cho mọi thẻ không lỗi asset (AD7); `title` cho Chỉnh sửa lại.
   - Tab toàn dự án: state `overview`, `fileScope` gồm `overview`, `loadFiles` không trả rỗng khi `overview !== 'groups'`, nhớ `last-overview:<projectId>`.
4. `review-workspace.tsx`: câu và nút theo trạng thái (§4.2), không đổi luật server.
5. Tiêu chí chấp nhận (E2E cô lập):
   - Review trên thẻ **Hoàn thành** → `/review` → **không** có request `lock`, `heartbeat`, `annotation`, `mask`, `done`; về Home vẫn Hoàn thành.
   - Review trên thẻ **Cần review** → Đạt → Hoàn thành (một request `review`).
   - Tab Cần review/Hoàn thành liệt kê đúng ảnh của 2 nhóm cho ADMIN, chỉ ảnh có quyền cho người gán nhãn; số trên tab khớp `total`.
   - Quay về từ `/review` thì mở lại đúng tab.

### Phase 3: Paint (−) (Agent B; D4–D8)

Thứ tự: hàm thuần + test → canvas → workspace → kịch bản trình duyệt.

1. Unit test viết trước (phải đỏ trước khi cài):
   - `paint-subtract.test.ts`: điểm đầu hít biên khi nam châm tắt; từ chối khi xa biên; bỏ qua mask khóa; `closingHover`; tự giao.
   - `mask-cut.test.ts` (thêm, không sửa test cũ):
     - đường gấp khúc 4 điểm biên → trong → trong → biên tách đúng theo đường, tổng diện tích giữ nguyên;
     - đường gấp khúc dừng giữa mask → đường chờ;
     - tự giao → lỗi;
     - mảnh mới label mới `r1` → `r<max+1>`, hai lần tách trong một thao tác ra hai số khác nhau;
     - label `A` giữ nguyên (AD5);
     - `meta.wartId` bị bỏ ở mảnh mới (AD6).
   - `polygon-paint.test.ts` (thêm):
     - `closed: false` với 3 điểm → cắt;
     - `closed: true` với 2 điểm → lỗi;
     - polygon trừ làm vỡ mask `w3` → mảnh nhỏ nhận `w<max+1>`.
2. Cài `paint-subtract.ts`, bộ cấp label, `applyPolylineCut`, `closed` trong `polygon-paint.ts`. Sau mỗi cụm: `npx vitest run <file>` rồi `npm run typecheck`.
3. Canvas + workspace theo bảng §4.3. Hai việc không làm ở đây:
   - không đụng guard 500 ms (C7, chờ người dùng);
   - không đổi luật nam châm ngoài điểm đầu Paint (−).
4. `canvas-browser-check`:
   - **Thêm:**
     1. Paint (−) nhấp xa biên → bản nháp rỗng, hướng dẫn ✗.
     2. Nam châm tắt, nhấp sát biên → điểm đầu vẫn lên biên.
     3. Nhấp biên trái, **nhấp đúp** biên phải (chuỗi 1, rồi 1-2) → tách, mảnh nhỏ label mới.
     4. Đường gấp khúc 4 điểm + Enter → tách theo đường.
     5. Dừng giữa mask → đường chờ.
     6. Khép về điểm đầu bằng nhấp đúp → trừ; dải trừ ngang mask cho 2 mảnh, mảnh nhỏ label mới.
     7. Bản nháp 2 điểm + rê chuột: phần trong "tam giác" không bị tô (so `Page.captureScreenshot`, cắt 3 px mép).
     8. P vẫn: nhấp đúp chỗ mới chỉ chấm điểm.
   - **Sửa** (ghi từng kiểm vào CHANGELOG kèm "người dùng xác nhận 2026-11-28"):
     - "Paint (−) inside a mask cuts a hole and keeps its id" (`canvas-browser-check.mjs:324`): D5 làm thao tác này không còn khả thi. Đổi thành kiểm bị từ chối.
     - "Paint (−) across a mask splits it into two masks with the same label": nay phải khép về điểm đầu; kỳ vọng label mới.
     - "double-click on a NEW spot only places the point (no auto-apply)": chuyển sang công cụ P. Ở Paint (−) kỳ vọng ngược lại (AD2).
     - Các kiểm 2 điểm hiện có (`:337-393`): giữ nguyên, phải vẫn qua.
5. Đo lại trên dữ liệu thật bằng harness Phase 0. Báo tỉ lệ `split` trước/sau.

### Phase 4: tài liệu, cổng, báo cáo (mỗi agent)

- `ARCHITECTURE.md`:
  - "Yêu cầu người dùng đã chốt": các mục 23–25 đã thêm ở trạng thái kế hoạch; đổi thành "đã cài đặt" kèm ngày;
  - bảng API (`grouped=1`), hợp đồng dữ liệu (`frameAssignees`).
- `EDITOR_PIPELINE.md`: viết lại phần (−) của "Hợp đồng Paint" theo §4.3; thêm ngoại lệ D5 ở mục Magnet.
- `REVIEW_AND_ASSIGNMENT.md`: §1 (giả định cộng dồn → xác nhận), §3.4 (hiển thị), §4 (trang `/review` mọi trạng thái), thêm mục tab toàn dự án.
- `GROUPS_AND_IMPORT.md` §4.
- `AGENT_GUIDE.md` §6: thêm hàng cho `paint-subtract.ts`, `assignment-display.ts`, `home-filters.ts`.
- `CHANGELOG.md`; baseline trong `CLAUDE.md` gốc repo và `ENGINEERING_POLICY.md` §3.3.
- 4 cổng + `canvas-browser-check` + E2E cô lập. Báo cáo theo AGENT_GUIDE §5.3: đã đổi gì, lệnh + kết quả thật, cái gì **chưa** kiểm chứng (dữ liệu thật trên trình duyệt, Postgres thật, mobile, Safari/Firefox).
- Không commit, push, deploy nếu người dùng chưa yêu cầu.

---

## 6. Bản đồ ảnh hưởng

| Vùng | Phase | Rủi ro | Kiểm tra |
| --- | --- | --- | --- |
| `types/index.ts` (`frameAssignees?`) | 1 | Thấp: trường tùy chọn | `typecheck` toàn dự án |
| `group-service.listGroups` | 1 | Thêm một truy vấn song song; số liệu cũ không đổi | `group-access.test.ts` giữ nguyên kỳ vọng |
| `access-service.ts` | — | **Không sửa** (D1) | — |
| Route `files` (`grouped`) | 2 | Thấp: tham số mới, mặc định như cũ | Test route mới + test cũ; sidebar editor và Done & Next không truyền tham số nên không đổi |
| `dashboard.tsx`, `file-assign-bar.tsx`, `group-assign-dialog.tsx`, `review-workspace.tsx` | 1–2 | UI | E2E cô lập; ghi rõ phần chưa kiểm |
| `polygon-paint.ts`, `mask-cut.ts`, `polygon-labels.ts`, `paint-subtract.ts` | 3 | Cao: hình học, đổi label | Unit test + toàn bộ test hình học + harness dữ liệu thật |
| `editor-canvas.tsx` | 3 | Cao: chuột, render | `canvas-browser-check` đủ kịch bản cũ + mới |
| `editor-workspace.tsx` | 3 | Trung bình: chỉ panel phải | Save policy, khóa, tab Review không đổi; E2E tab Review 2026-11-25 nếu chạy lại được |
| `polygon-geometry.splitPolygonWithCut` | 3 | Dùng chung với công cụ `cut` (ẩn khỏi thanh công cụ) | Không đổi chữ ký; nhãn mới gán ở `mask-cut`, không ở lõi |
| Export/ZIP/COCO/Drive, lock, save | — | Không đổi | Toàn bộ test |
| Dữ liệu cũ | — | Annotation đã lưu không bị đổi khi mở; label mới chỉ sinh khi người dùng thao tác | — |

## 7. Ngoài phạm vi và câu hỏi còn mở

- **Lọc theo người làm (admin)**: người dùng nói "có thể" nhưng không chọn ở câu hỏi D3. Đưa vào backlog.
- **Bộ lọc ở sidebar editor**: không chọn.
- **B2/B3: lưu ngầm hạ ảnh Hoàn thành về Bản nháp khi chỉ mở editor.** D2 đã có đường không qua editor. Sửa trong editor đụng save policy (vùng rủi ro cao), cần người dùng quyết riêng. Có hai hướng:
  1. vector hóa một lần không tính là sửa;
  2. server bỏ qua lần lưu không đổi nội dung.

  Nên tái hiện trên trình duyệt trước khi đề xuất.
- **Guard 500 ms (C7)**: vẫn chờ người dùng chọn từ 2026-11-24 (REVIEW_AND_ASSIGNMENT §8). Phase 3 đổi cách kết thúc, nên chạy lại kịch bản đó và báo kết quả.
- **AD4 (tách nhiều mask một lần)**: hỏi sau Phase 0, kèm số liệu.
- **Lỗ**: đường chạm lỗ vẫn bị từ chối (C10). D5 bỏ cách tạo lỗ bằng Paint (−). Sau khi phát hành cần hỏi lại người dùng có cần cách khác để tạo lỗ không.
- Ảnh `REVIEW` có trong ZIP đầy đủ/Drive: vẫn chờ xác nhận từ 2026-11-25.

## Kết quả Phase 0

Agent B, 2026-11-30. Không ghi gì vào dữ liệu thật.

**Baseline** (trước khi sửa):

- typecheck sạch;
- 392 test cũ qua (3 ô đỏ lúc đó là test viết trước của Agent A, phần A);
- `canvas-browser-check` **83/84** trên dev server cô lập. Ô đỏ đúng như baseline: "a second cut joining the pending one…".

**Harness** (script nháp ngoài repo, chạy bằng vitest với `--dir` trỏ ra scratchpad):

- Dữ liệu: đọc **chỉ đọc** 11 prelabel trong `drive/prelabel-production/prelabels`, 1.242 polygon.
- Cách đo: mỗi ảnh 40 đường ngẫu nhiên đi xuyên một mask mục tiêu (diện tích > 150 px²), tổng 440 đường. Chạy `applyLineCut` hiện tại, dung sai 5 px.

| Kịch bản | Kết quả |
| --- | --- |
| Hai đầu nhấp **ngoài** mask, không chọn mask (mosaic thật) | Tách đúng mask mục tiêu 212/440 (48 %); tách **mảnh hàng xóm** 99; đường chờ trên mảnh hàng xóm 114; đường chờ đúng mask 15 |
| Đường đi xuyên hẳn ≥ 2 mask | 194/440 đường; 161 trong số đó chỉ 1 mask được tách |
| Hai đầu **neo đúng biên** mask mục tiêu, mask đó **đang chọn** | Tách 406/407 (1 lỗi "vùng quá nhỏ"); 73/73 mask tự chạm vẫn tách được |
| Hai đầu neo đúng biên, **không** chọn mask | Tách đúng 360/407 (88 %); 43 thành đường chờ trên mảnh hàng xóm chồng mép |
| Nam châm tắt, hai đầu nhấp lệch 10 px **vào trong** mask (ngoài dung sai) | Đường chờ 166/208 (80 %); tách 39 |
| Polygon tự chạm/tự cắt trong dữ liệu | 321/1.242 (26 %), khớp số đo 2026-11-13 |

**Kết luận:**

- **C5 (một mask đích) xác nhận.** Trên mosaic thật, đường thường chạm 2–5 mảnh. Luật "mask có phần đường dài nhất" chọn sai mảnh khá thường xuyên.
  - Đã xử lý trong phạm vi **một** mask đích: ưu tiên mask có biên chứa điểm đầu, mà D5 bắt buộc nên mask này luôn có (quyết định của agent, ghi ở `mask-cut.ts`).
  - Tách **nhiều mask một lần** (AD4) **không cài**, chờ người dùng duyệt kèm số liệu trên.
- **C6 (mask tự chạm) bác bỏ** cho trường hợp thực tế (đầu mút trên biên): 73/73 vẫn tách. Không sửa.
- **C4 (nam châm tắt → đường chờ) xác nhận:** 80 % đường chờ. D5 (điểm đầu luôn hít biên) xử lý đầu đường; đầu cuối vẫn theo dung sai, ô hướng dẫn báo ✓/○.
- C1 (tam giác tô đỏ) và C3 (nhấp đúp điểm cuối không cắt): đã xác nhận bằng code; sửa ở Phase 3, có kiểm trình duyệt.

**Sau AD4 (2026-12-01, Agent C)**, đo lại trên cùng 440 đường (hai đầu ngoài mask, không chọn mask): **184/194** đường đi xuyên ≥ 2 mask tách đủ mọi mask đó (trước: 33/194, vì 161 chỉ tách 1 mask); **916/929** mask bị đi xuyên được tách; mask mục tiêu được tách 421/440 (trước 212/440); 12 đường thành đường chờ; chậm nhất 7,2 ms một đường (Node). Luật `startPolygonId` của Agent B được bỏ.

**Sau Phase 3**, đo lại bằng cùng harness: hai đầu neo trên biên mask mục tiêu, không chọn mask, truyền `startPolygonId` như canvas → tách đúng mask **406/407** (trước: 360/407). Kịch bản "hai đầu ngoài mask" không còn xảy ra trong UI, vì điểm đầu bắt buộc trên biên.
