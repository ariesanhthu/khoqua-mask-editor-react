import { beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * "Người label" trên thẻ ảnh ở Home (người dùng xác nhận 2026-12-01): `FileListItem.labeledBy` = người lưu hoặc nộp
 * mask gần nhất (`annotations.last_edited_by` → `users.display_name`). Duyệt Đạt/Cần sửa không đổi người này.
 * Chạy route handler thật trên PGlite trong bộ nhớ; chỉ giả lập người đang đăng nhập (như file-assignment-service.test.ts).
 */
const session = vi.hoisted(() => ({ user: { userId: 'admin', displayName: 'Admin', role: 'ADMIN' } }));
vi.mock('server-only', () => ({}));
vi.mock('./auth', () => ({ requireAuth: async () => session.user }));

import { getDb } from './db';
import { reviewAnnotation } from './annotation-service';
import { GET as listFiles } from '../app/api/projects/[projectId]/files/route';

type Item = { id: string; annotationState: string; labeledBy?: { userId: string; displayName: string } };
const as = (userId: string, role = 'ANNOTATOR') => { session.user = { userId, displayName: userId, role }; };
const items = async (query = '') => {
  const response = await listFiles(new Request(`https://test/api/projects/p1/files${query}`), { params: Promise.resolve({ projectId: 'p1' }) });
  return ((await response.json()) as { items: Item[] }).items;
};
const byId = async (query = '') => Object.fromEntries((await items(query)).map((item) => [item.id, item]));

beforeAll(async () => {
  for (const key of ['DATABASE_URL', 'POSTGRES_URL', 'NEON_DATABASE_URL', 'VERCEL', 'BOOTSTRAP_ADMIN_PASSWORD']) vi.stubEnv(key, '');
  vi.stubEnv('PGLITE_DATA_PATH', 'memory://');
  const db = await getDb();
  for (const [id, role] of [['admin', 'ADMIN'], ['an', 'ANNOTATOR'], ['binh', 'ANNOTATOR'], ['rv', 'REVIEWER']]) {
    await db.prepare('INSERT INTO users (id, display_name, hashed_password, role) VALUES (?, ?, ?, ?)').run(id, `Tên ${id}`, 'test', role);
  }
  await db.prepare("INSERT INTO projects (id, name, created_at) VALUES ('p1', 'p1', '2026-12-01')").run();
  await db.prepare("INSERT INTO datasets (id, project_id, name) VALUES ('d1', 'p1', 'p1')").run();
  await db.prepare("INSERT INTO file_groups (id, project_id, name) VALUES ('g1', 'p1', '8582')").run();
  const rows: Array<[string, string, number]> = [
    ['f1', 'UNSTARTED', 0], ['f2', 'DRAFT', 1], ['f3', 'REVIEW', 2], ['f4', 'REVIEW', 3], ['f5', 'DRAFT', 1],
  ];
  for (const [id, state, revision] of rows) {
    await db.prepare(`INSERT INTO dataset_files (id, dataset_id, external_key, image_drive_file_id, prediction_drive_file_id,
      image_filename, prediction_filename, width, height, group_id, annotation_state, latest_revision)
      VALUES (?, 'd1', ?, 'image', 'mask', 'image.png', 'mask.png', 8, 6, 'g1', ?, ?)`).run(id, `8582_0${id.slice(1)}`, state, revision);
  }
  const annotation = (fileId: string, revision: number, status: string, editor: string) => db.prepare(`INSERT INTO annotations
    (dataset_file_id, revision, status, segmentation_json, breakpoints_json, last_edited_by)
    VALUES (?, ?, ?, '{"humanAction":"MODIFIED","maskOperations":[]}', '{"state":"NOT_ANNOTATED","points":[]}', ?)`).run(fileId, revision, status, editor);
  await annotation('f2', 1, 'DRAFT', 'an');
  await annotation('f3', 2, 'REVIEW', 'binh');
  await annotation('f4', 3, 'REVIEW', 'an');
  // Tài khoản đã bị xóa: không có hàng users tương ứng.
  await annotation('f5', 1, 'DRAFT', 'ghost');
  await db.prepare("INSERT INTO group_assignments (group_id, user_id) VALUES ('g1', 'rv')").run();
}, 30_000);

describe('FileListItem.labeledBy', () => {
  it('ảnh đã có annotation trả người lưu/nộp gần nhất; ảnh chưa làm không có trường này', async () => {
    as('admin', 'ADMIN');
    const files = await byId();
    expect(files.f1.labeledBy).toBeUndefined();
    expect('labeledBy' in files.f1).toBe(false);
    expect(files.f2.labeledBy).toEqual({ userId: 'an', displayName: 'Tên an' });
    expect(files.f3.labeledBy).toEqual({ userId: 'binh', displayName: 'Tên binh' });
  });

  it('duyệt Đạt (REVIEW → DONE) và Cần sửa (REVIEW → DRAFT) giữ nguyên người label, không thành người duyệt', async () => {
    expect(await reviewAnnotation('f3', 'rv', 'APPROVE', 2)).toMatchObject({ annotationState: 'DONE' });
    expect(await reviewAnnotation('f4', 'admin', 'REJECT', 3)).toMatchObject({ annotationState: 'DRAFT' });
    as('admin', 'ADMIN');
    const files = await byId();
    expect(files.f3).toMatchObject({ annotationState: 'DONE', labeledBy: { userId: 'binh', displayName: 'Tên binh' } });
    expect(files.f4).toMatchObject({ annotationState: 'DRAFT', labeledBy: { userId: 'an', displayName: 'Tên an' } });
  });

  it('tài khoản không còn trong bảng users: bỏ trường, không lộ id thô', async () => {
    as('admin', 'ADMIN');
    expect((await byId()).f5.labeledBy).toBeUndefined();
  });

  it('người không phải ADMIN có quyền xem nhóm cũng nhận labeledBy; bộ lọc và số đếm không đổi', async () => {
    as('rv', 'REVIEWER');
    const done = await items('?groupId=g1&annotationState=DONE');
    expect(done.map((file) => [file.id, file.labeledBy?.displayName])).toEqual([['f3', 'Tên binh']]);
    const response = await listFiles(new Request('https://test/api/projects/p1/files?annotationState=UNSTARTED,DRAFT'), { params: Promise.resolve({ projectId: 'p1' }) });
    expect(await response.json()).toMatchObject({ total: 4 });
  });
});
