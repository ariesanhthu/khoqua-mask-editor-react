import 'server-only';

import type { PersonProgress, ProjectPeopleProgress } from '@/types';
import { getDb, nowISO } from './db';

/** Ảnh thuộc dự án (mọi dataset của dự án). Dùng làm subquery, tham số: projectId. */
const PROJECT_FILES_SQL = `SELECT df.id, df.group_id, df.annotation_state FROM dataset_files df
  JOIN datasets d ON d.id = df.dataset_id WHERE d.project_id = ?`;

/**
 * Phần việc của từng người (2026-12-03, dashboard Tiến độ cho ADMIN). Cùng luật với "Làm ảnh tiếp theo":
 * - ảnh được giao riêng cho người đó;
 * - ảnh trong nhóm được giao cả nhóm cho người đó, TRỪ ảnh đã giao riêng cho người khác.
 * Ảnh trong nhóm giao cho nhiều người (không giao riêng) được tính cho mỗi người và đếm vào `shared`.
 * Khi chuyển sang "một Người làm mỗi ảnh" (PLAN_20261201) chỉ cần đổi biểu thức này.
 * Tham số: projectId, projectId.
 */
const SCOPE_SQL = `SELECT a.user_id, pf.id AS file_id FROM assignments a
    JOIN (${PROJECT_FILES_SQL}) pf ON pf.id = a.dataset_file_id
  UNION
  SELECT ga.user_id, pf.id AS file_id FROM group_assignments ga
    JOIN (${PROJECT_FILES_SQL}) pf ON pf.group_id = ga.group_id
    WHERE NOT EXISTS (SELECT 1 FROM assignments a2 WHERE a2.dataset_file_id = pf.id AND a2.user_id <> ga.user_id)`;

type Count = number | string | null;

/**
 * Tiến độ theo người của một dự án. Chỉ liệt kê người đang được giao (cả nhóm hoặc riêng ảnh) trong dự án này;
 * người không được giao gì không xuất hiện, kể cả khi họ từng lưu ảnh. Null khi dự án không tồn tại.
 * Route phải chặn người không phải ADMIN trước khi gọi.
 */
export async function getPeopleProgress(projectId: string): Promise<ProjectPeopleProgress | null> {
  const db = await getDb();
  const now = nowISO();
  const [project, people, counts, labeled, locks] = await Promise.all([
    db.prepare<{ id: string }>('SELECT id FROM projects WHERE id = ?').get(projectId),
    db.prepare<{ id: string; display_name: string; role: string; groups: Count; frames: Count }>(`SELECT u.id, u.display_name, u.role,
        (SELECT COUNT(*) FROM group_assignments ga JOIN file_groups g ON g.id = ga.group_id
          WHERE ga.user_id = u.id AND g.project_id = ?) AS groups,
        (SELECT COUNT(*) FROM assignments a JOIN (${PROJECT_FILES_SQL}) pf ON pf.id = a.dataset_file_id
          WHERE a.user_id = u.id) AS frames
      FROM users u
      WHERE u.id IN (SELECT ga.user_id FROM group_assignments ga JOIN file_groups g ON g.id = ga.group_id WHERE g.project_id = ?)
         OR u.id IN (SELECT a.user_id FROM assignments a JOIN (${PROJECT_FILES_SQL}) pf ON pf.id = a.dataset_file_id)`)
      .all(projectId, projectId, projectId, projectId),
    db.prepare<{ user_id: string; total: Count; unstarted: Count; draft: Count; review: Count; done: Count; shared: Count }>(`WITH scope AS (${SCOPE_SQL})
      SELECT s.user_id, COUNT(*) AS total,
        COUNT(CASE WHEN pf.annotation_state = 'UNSTARTED' THEN 1 END) AS unstarted,
        COUNT(CASE WHEN pf.annotation_state = 'DRAFT' THEN 1 END) AS draft,
        COUNT(CASE WHEN pf.annotation_state = 'REVIEW' THEN 1 END) AS review,
        COUNT(CASE WHEN pf.annotation_state = 'DONE' THEN 1 END) AS done,
        COUNT(CASE WHEN EXISTS (SELECT 1 FROM scope s2 WHERE s2.file_id = s.file_id AND s2.user_id <> s.user_id) THEN 1 END) AS shared
      FROM scope s JOIN (${PROJECT_FILES_SQL}) pf ON pf.id = s.file_id
      GROUP BY s.user_id`).all(projectId, projectId, projectId),
    db.prepare<{ user_id: string; labeled: Count; last_saved_at: string | null }>(`SELECT an.last_edited_by AS user_id, COUNT(*) AS labeled,
        MAX(an.updated_at) AS last_saved_at
      FROM annotations an JOIN (${PROJECT_FILES_SQL}) pf ON pf.id = an.dataset_file_id
      GROUP BY an.last_edited_by`).all(projectId),
    db.prepare<{ user_id: string; locked: Count }>(`SELECT fl.user_id, COUNT(*) AS locked
      FROM file_locks fl JOIN (${PROJECT_FILES_SQL}) pf ON pf.id = fl.dataset_file_id
      WHERE fl.expires_at > ?
      GROUP BY fl.user_id`).all(projectId, now),
  ]);
  if (!project) return null;
  const countsBy = new Map(counts.map((row) => [row.user_id, row]));
  const labeledBy = new Map(labeled.map((row) => [row.user_id, row]));
  const locksBy = new Map(locks.map((row) => [row.user_id, Number(row.locked)]));
  const result = people.map((person): PersonProgress => {
    const count = countsBy.get(person.id);
    const work = labeledBy.get(person.id);
    return {
      userId: person.id,
      displayName: person.display_name,
      role: person.role as PersonProgress['role'],
      groups: Number(person.groups || 0),
      frames: Number(person.frames || 0),
      total: Number(count?.total || 0),
      unstarted: Number(count?.unstarted || 0),
      draft: Number(count?.draft || 0),
      review: Number(count?.review || 0),
      done: Number(count?.done || 0),
      shared: Number(count?.shared || 0),
      labeled: Number(work?.labeled || 0),
      lastSavedAt: work?.last_saved_at ?? null,
      locked: locksBy.get(person.id) ?? 0,
    };
  });
  result.sort((a, b) => a.displayName.localeCompare(b.displayName, 'vi', { numeric: true }));
  return { people: result, generatedAt: now };
}
