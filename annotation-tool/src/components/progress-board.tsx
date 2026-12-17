'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FileGroupSummary, PersonProgress } from '@/types';
import { getPeopleProgress } from '@/lib/api-client';
import { describeGroupAssignment } from '@/lib/assignment-display';
import {
  assignmentSource, barSegments, countsSentence, percentDone, relativeTime, sortGroups, sortPeople,
  type Counts, type GroupSort, type PeopleSort,
} from '@/lib/progress-display';

/**
 * Dashboard Tiến độ cho ADMIN (người dùng yêu cầu 2026-12-03):
 * - Theo người: chỉ người đang được giao. Mọi thanh dùng chung một thang (phần việc lớn nhất),
 *   nên độ dài thanh cho thấy khối lượng, phần màu cho thấy tiến độ.
 * - Theo nhóm: số ảnh hoàn thành của mỗi nhóm, thanh 100 %; bấm để mở nhóm.
 */
const peopleSorts: Array<{ value: PeopleSort; label: string }> = [
  { value: 'name', label: 'Tên' },
  { value: 'remaining', label: 'Còn nhiều việc' },
  { value: 'slowest', label: 'Tỉ lệ thấp' },
];
const groupSorts: Array<{ value: GroupSort; label: string }> = [
  { value: 'name', label: 'Tên' },
  { value: 'least-done', label: 'Tỉ lệ thấp' },
];

export default function ProgressBoard({ projectId, groups, groupsLoading, ungrouped, onOpenGroup, onRefreshGroups, onGoAssign }: {
  projectId: string;
  groups: FileGroupSummary[];
  groupsLoading: boolean;
  ungrouped: number;
  onOpenGroup(id: string): void;
  onRefreshGroups(): void;
  onGoAssign(): void;
}) {
  const [people, setPeople] = useState<PersonProgress[]>([]);
  const [loadedFor, setLoadedFor] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [peopleSort, setPeopleSort] = useState<PeopleSort>('name');
  const [groupSort, setGroupSort] = useState<GroupSort>('name');
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    if (!projectId) return;
    const requestId = ++requestRef.current;
    setLoading(true);
    setError('');
    try {
      const result = await getPeopleProgress(projectId);
      if (requestId !== requestRef.current) return;
      setPeople(result.people);
      setLoadedFor(projectId);
      setUpdatedAt(new Date());
    } catch (caught) {
      if (requestId !== requestRef.current) return;
      setError((caught as { message?: string })?.message || 'Không tải được tiến độ theo người.');
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    // Đọc dữ liệu khi mở tab hoặc đổi dự án; setState nằm sau await trong load().
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const refresh = () => { void load(); onRefreshGroups(); };
  const shownPeople = loadedFor === projectId ? sortPeople(people, peopleSort) : [];
  const scale = Math.max(0, ...shownPeople.map((person) => person.total));
  const shownGroups = sortGroups(groups, groupSort);
  const firstLoad = loading && loadedFor !== projectId;

  return (
    <div className="progress-board">
      <div className="progress-board-bar">
        <StatusLegend />
        <div className="progress-board-refresh">
          {updatedAt ? <span>Cập nhật lúc {updatedAt.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}</span> : null}
          <button className="button ghost" type="button" disabled={loading || groupsLoading} onClick={refresh}>
            {loading || groupsLoading ? 'Đang tải…' : 'Làm mới'}
          </button>
        </div>
      </div>

      <section className="panel progress-section" aria-labelledby="progress-people-title" aria-busy={loading}>
        <div className="progress-section-head">
          <div>
            <h2 id="progress-people-title">Theo người</h2>
            <p className="section-hint">
              {shownPeople.length
                ? `${shownPeople.length} người đang được giao. Thanh càng dài là càng nhiều ảnh được giao.`
                : 'Chỉ hiện người đang được giao cả nhóm hoặc từng ảnh.'}
            </p>
          </div>
          <SortSwitch<PeopleSort> label="Sắp người theo" options={peopleSorts} value={peopleSort} onChange={setPeopleSort} />
        </div>

        {error ? (
          <div className="progress-error" role="alert">
            <p>{error}</p>
            <button className="button ghost" type="button" onClick={() => void load()}>Thử lại</button>
          </div>
        ) : firstLoad ? (
          <ol className="progress-rows" aria-hidden="true">{[0, 1, 2].map((key) => <li key={key} className="progress-row skeleton-row" />)}</ol>
        ) : shownPeople.length ? (
          <ol className="progress-rows">
            {shownPeople.map((person) => <PersonRow key={person.userId} person={person} scale={scale} />)}
          </ol>
        ) : (
          <div className="progress-empty">
            <p>Chưa giao ảnh cho ai trong dự án này.</p>
            <button className="button primary" type="button" onClick={onGoAssign}>Đi tới Nhóm & ảnh để phân công</button>
          </div>
        )}
      </section>

      <section className="panel progress-section" aria-labelledby="progress-groups-title" aria-busy={groupsLoading}>
        <div className="progress-section-head">
          <div>
            <h2 id="progress-groups-title">Theo nhóm</h2>
            <p className="section-hint">
              {groups.length ? `${groups.length} nhóm. Bấm một nhóm để mở danh sách ảnh.` : 'Dự án chưa có nhóm ảnh.'}
              {ungrouped ? ` ${ungrouped} ảnh chưa thuộc nhóm nào, không tính ở đây.` : ''}
            </p>
          </div>
          <SortSwitch<GroupSort> label="Sắp nhóm theo" options={groupSorts} value={groupSort} onChange={setGroupSort} />
        </div>
        {groupsLoading && !groups.length ? (
          <ol className="progress-rows" aria-hidden="true">{[0, 1, 2].map((key) => <li key={key} className="progress-row skeleton-row" />)}</ol>
        ) : groups.length ? (
          <ol className="progress-rows">
            {shownGroups.map((group) => <GroupRow key={group.id} group={group} onOpen={() => onOpenGroup(group.id)} />)}
          </ol>
        ) : null}
      </section>
    </div>
  );
}

function PersonRow({ person, scale }: { person: PersonProgress; scale: number }) {
  const source = assignmentSource(person);
  const saved = relativeTime(person.lastSavedAt);
  const notes: string[] = [];
  if (person.review) notes.push(`${person.review} cần review`);
  if (person.draft) notes.push(`${person.draft} bản nháp`);
  if (person.unstarted) notes.push(`${person.unstarted} chưa làm`);
  return (
    <li className="progress-row">
      <div className="progress-who">
        <strong>{person.displayName}</strong>
        {person.role === 'REVIEWER' ? <span className="role-tag">Người duyệt</span> : null}
        {source ? <small>{source}</small> : null}
      </div>
      <div className="progress-track-cell">
        <StackBar counts={person} scale={scale} />
        <p className="progress-notes">
          {person.total ? (notes.length ? notes.join(', ') : 'Đã hoàn thành hết') : 'Phần được giao chưa có ảnh nào'}
          {person.shared ? <span title="Ảnh trong nhóm giao cho nhiều người được tính cho mỗi người.">Chung với người khác {person.shared} ảnh</span> : null}
          {person.locked ? <span className="live"><i aria-hidden="true" />Đang mở {person.locked} ảnh</span> : null}
          {saved ? <span>Lưu gần nhất {saved}</span> : null}
        </p>
      </div>
      <Score counts={person} />
    </li>
  );
}

function GroupRow({ group, onOpen }: { group: FileGroupSummary; onOpen(): void }) {
  const assignment = describeGroupAssignment(group);
  const who = assignment.empty ? 'Chưa giao cho ai' : [assignment.group !== 'chưa giao' ? assignment.group : '', assignment.frame ? `giao riêng ${assignment.frame}` : '']
    .filter(Boolean).join('; ');
  return (
    <li className="progress-row is-group">
      <button type="button" className="progress-row-button" onClick={onOpen} aria-label={`Mở nhóm ${group.name}. ${countsSentence(group)}`}>
        <div className="progress-who">
          <strong>{group.name}</strong>
          <small className={assignment.empty ? 'warn' : ''}>{who}</small>
        </div>
        <div className="progress-track-cell">
          <StackBar counts={group} />
          {group.locked ? <p className="progress-notes"><span className="live"><i aria-hidden="true" />Đang mở {group.locked} ảnh</span></p> : null}
        </div>
        <Score counts={group} />
      </button>
    </li>
  );
}

function StackBar({ counts, scale }: { counts: Counts; scale?: number }) {
  const segments = barSegments(counts, scale ?? counts.total);
  const length = scale && scale > 0 ? (counts.total / scale) * 100 : 100;
  return (
    <div className="stack-bar" role="img" aria-label={countsSentence(counts)} title={countsSentence(counts)}>
      <div className="stack-bar-fill" style={{ width: `${length}%` }}>
        {segments.filter((segment) => segment.count > 0).map((segment) => (
          <span key={segment.key} className={`stack-seg ${segment.key}`} style={{ flexGrow: segment.count }} />
        ))}
      </div>
    </div>
  );
}

function Score({ counts }: { counts: Counts }) {
  return (
    <div className="progress-score">
      <strong><span>{counts.done}</span>/{counts.total}</strong>
      <small>{counts.total ? `${percentDone(counts)} % hoàn thành` : 'chưa có ảnh'}</small>
    </div>
  );
}

function StatusLegend() {
  return (
    <p className="status-legend" aria-label="Chú thích màu">
      <span><i className="stack-seg done" aria-hidden="true" />Hoàn thành</span>
      <span><i className="stack-seg review" aria-hidden="true" />Cần review</span>
      <span><i className="stack-seg draft" aria-hidden="true" />Bản nháp</span>
      <span><i className="stack-seg unstarted" aria-hidden="true" />Chưa làm</span>
    </p>
  );
}

function SortSwitch<T extends string>({ label, options, value, onChange }: {
  label: string; options: Array<{ value: T; label: string }>; value: T; onChange(value: T): void;
}) {
  return (
    <div className="sort-switch" role="group" aria-label={label}>
      <span aria-hidden="true">Sắp theo</span>
      {options.map((option) => (
        <button key={option.value} type="button" className={value === option.value ? 'active' : ''} aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}>{option.label}</button>
      ))}
    </div>
  );
}
