import { beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Dashboard Tiến độ theo người (2026-12-03): chạy route thật trên PGlite trong bộ nhớ, chỉ giả lập người đăng nhập.
 * Người dùng yêu cầu: chỉ hiện người được giao, không hiện người không được giao.
 */
const session = vi.hoisted(() => ({ user: { userId: 'admin', displayName: 'Admin', role: 'ADMIN' } }));
vi.mock('server-only', () => ({}));
vi.mock('./auth', () => ({ requireAuth: async () => session.user }));

import { getDb } from './db';
import { GET as getProgress } from '../app/api/projects/[projectId]/progress/route';
import type { PersonProgress, ProjectPeopleProgress } from '@/types';

const as = (userId: string, role = 'ANNOTATOR') => { session.user = { userId, displayName: userId, role }; };
const call = (projectId = 'p1') => getProgress(new Request(`https://test/api/projects/${projectId}/progress`), { params: Promise.resolve({ projectId }) });
const people = async () => {
  const response = await call();
  expect(response.status).toBe(200);
  return Object.fromEntries(((await response.json()) as ProjectPeopleProgress).people.map((p) => [p.userId, p] as [string, PersonProgress]));
};

beforeAll(async () => {
  for (const key of ['DATABASE_URL', 'POSTGRES_URL', 'NEON_DATABASE_URL', 'VERCEL', 'BOOTSTRAP_ADMIN_PASSWORD']) vi.stubEnv(key, '');
  vi.stubEnv('PGLITE_DATA_PATH', 'memory://');
  const db = await getDb();
  for (const [id, role] of [['admin', 'ADMIN'], ['an', 'ANNOTATOR'], ['binh', 'ANNOTATOR'], ['chi', 'ANNOTATOR'], ['idle', 'ANNOTATOR'], ['rv', 'REVIEWER']]) {
    await db.prepare('INSERT INTO users (id, display_name, hashed_password, role) VALUES (?, ?, ?, ?)').run(id, `Tên ${id}`, 'test', role);
  }
  for (const project of ['p1', 'p2']) {
    await db.prepare("INSERT INTO projects (id, name, created_at) VALUES (?, ?, '2026-12-03')").run(project, project);
    await db.prepare('INSERT INTO datasets (id, project_id, name) VALUES (?, ?, ?)').run(`d-${project}`, project, project);
  }
  await db.prepare("INSERT INTO file_groups (id, project_id, name) VALUES ('g1', 'p1', 'nhom-1'), ('g2', 'p1', 'nhom-2'), ('gx', 'p2', 'khac')").run();
  // g1: f1..f4, g2: f5..f6, gx (dự án khác): x1.
  const rows: Array<[string, string, string, string]> = [
    ['f1', 'g1', 'UNSTARTED', 'd-p1'], ['f2', 'g1', 'DRAFT', 'd-p1'], ['f3', 'g1', 'REVIEW', 'd-p1'], ['f4', 'g1', 'DONE', 'd-p1'],
    ['f5', 'g2', 'UNSTARTED', 'd-p1'], ['f6', 'g2', 'DONE', 'd-p1'], ['x1', 'gx', 'DONE', 'd-p2'],
  ];
  for (const [id, group, state, dataset] of rows) {
    await db.prepare(`INSERT INTO dataset_files (id, dataset_id, external_key, image_drive_file_id, prediction_drive_file_id,
      image_filename, prediction_filename, width, height, group_id, annotation_state)
      VALUES (?, ?, ?, 'image', 'mask', 'image.png', 'mask.png', 8, 6, ?, ?)`).run(id, dataset, id, group, state);
  }
  const annotation = (fileId: string, editor: string, at: string) => db.prepare(`INSERT INTO annotations
    (dataset_file_id, revision, status, segmentation_json, breakpoints_json, last_edited_by, updated_at)
    VALUES (?, 1, 'DRAFT', '{}', '{}', ?, ?)`).run(fileId, editor, at);
  await annotation('f2', 'an', '2026-12-03T08:00:00Z');
  await annotation('f3', 'binh', '2026-12-03T09:00:00Z');
  await annotation('f4', 'an', '2026-12-03T09:30:00Z');
  await annotation('x1', 'an', '2026-12-03T11:00:00Z');
  // idle từng lưu ảnh nhưng không được giao gì: không được xuất hiện.
  await annotation('f6', 'idle', '2026-12-02T09:00:00Z');
  // g1 giao cho an và binh; f1 giao riêng cho chi (nên an/binh không tính f1); f5 giao riêng cho binh.
  await db.prepare("INSERT INTO group_assignments (group_id, user_id) VALUES ('g1', 'an'), ('g1', 'binh'), ('gx', 'rv')").run();
  await db.prepare("INSERT INTO assignments (id, dataset_file_id, user_id) VALUES ('a1', 'f1', 'chi'), ('a2', 'f5', 'binh')").run();
  await db.prepare(`INSERT INTO file_locks (dataset_file_id, user_id, session_id, lock_token_hash, expires_at)
    VALUES ('f2', 'an', 's1', 'h', '2999-01-01T00:00:00Z'), ('f3', 'binh', 's2', 'h', '2000-01-01T00:00:00Z')`).run();
}, 30_000);

describe('GET /api/projects/:id/progress', () => {
  it('chỉ liệt kê người được giao trong dự án này, sắp theo tên', async () => {
    as('admin', 'ADMIN');
    const response = await call();
    const body = (await response.json()) as ProjectPeopleProgress;
    expect(body.people.map((p) => p.userId)).toEqual(['an', 'binh', 'chi']);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('phần việc = ảnh của nhóm được giao trừ ảnh giao riêng cho người khác, cộng ảnh giao riêng', async () => {
    as('admin', 'ADMIN');
    const list = await people();
    expect(list.an).toMatchObject({ groups: 1, frames: 0, total: 3, unstarted: 0, draft: 1, review: 1, done: 1, shared: 3 });
    expect(list.binh).toMatchObject({ groups: 1, frames: 1, total: 4, unstarted: 1, draft: 1, review: 1, done: 1, shared: 3 });
    expect(list.chi).toMatchObject({ groups: 0, frames: 1, total: 1, unstarted: 1, done: 0, shared: 0 });
  });

  it('đếm ảnh đã lưu và lần lưu gần nhất chỉ trong dự án; khóa hết hạn không tính', async () => {
    as('admin', 'ADMIN');
    const list = await people();
    expect(list.an).toMatchObject({ labeled: 2, lastSavedAt: '2026-12-03T09:30:00Z', locked: 1 });
    expect(list.binh).toMatchObject({ labeled: 1, locked: 0 });
    expect(list.chi).toMatchObject({ labeled: 0, lastSavedAt: null, locked: 0 });
  });

  it('người không phải ADMIN bị chặn 403; dự án không tồn tại trả 404', async () => {
    as('an');
    expect((await call()).status).toBe(403);
    as('rv', 'REVIEWER');
    expect((await call()).status).toBe(403);
    as('admin', 'ADMIN');
    expect((await call('missing')).status).toBe(404);
  });
});
