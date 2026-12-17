'use client';

import { useCallback, useDeferredValue, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import type { CurrentUser, FileGroupSummary, FileListItem, ProjectSummary } from '@/types';
import {
  autoGroupProject,
  disconnectGoogleDrive,
  exportProject,
  getCompletedProjectExport,
  getFiles,
  getGoogleDriveConnectionStatus,
  getGroups,
  getProjects,
  logout,
  projectExportDownloadUrl,
  setFileAssignee,
  syncProject,
  type GoogleDriveConnectionStatus,
} from '@/lib/api-client';
import { UNGROUPED_GROUP_ID } from '@/lib/file-groups';
import { describeFileWorkers, describeGroupAssignment, type Person } from '@/lib/assignment-display';
import { fileQueryParams, progressSegments, searchPlaceholder, type HomeFilter, type HomeOverview } from '@/lib/home-filters';
import AdminPanel from './admin-panel';
import dynamic from 'next/dynamic';

const FileVersions = dynamic(() => import('./file-versions'));
const GroupAssignDialog = dynamic(() => import('./group-assign-dialog'));
const FileAssignBar = dynamic(() => import('./file-assign-bar'));
const DatasetImport = dynamic(() => import('./dataset-import'));
const ProgressBoard = dynamic(() => import('./progress-board'));

type View = 'groups' | 'progress' | 'import' | 'admin';
type Filter = HomeFilter;

const views: Array<{ value: View; label: string }> = [
  { value: 'groups', label: 'Nhóm & ảnh' },
  // Dashboard tiến độ theo người và theo nhóm (người dùng yêu cầu 2026-12-03).
  { value: 'progress', label: 'Tiến độ' },
  { value: 'import', label: 'Nhập dữ liệu' },
  { value: 'admin', label: 'Quản trị' },
];

const filters: Array<{ value: Filter; label: string }> = [
  { value: 'ALL', label: 'Tất cả' },
  { value: 'TODO', label: 'Cần làm' },
  { value: 'DRAFT', label: 'Bản nháp' },
  // Duyệt theo ảnh (người dùng xác nhận 2026-11-17): Hoàn tất gán nhãn → Cần review → duyệt Đạt → Hoàn thành.
  { value: 'REVIEW', label: 'Cần review' },
  { value: 'DONE', label: 'Hoàn thành' },
  { value: 'LOCKED', label: 'Đang được mở' },
];

// Tab toàn dự án ở trang tổng quan (người dùng xác nhận 2026-11-28): xem ảnh Cần review / Hoàn thành xuyên mọi nhóm.
const overviews: Array<{ value: HomeOverview; label: string }> = [
  { value: 'groups', label: 'Theo nhóm' },
  { value: 'REVIEW', label: 'Cần review' },
  { value: 'DONE', label: 'Hoàn thành' },
];

const roleLabels: Record<CurrentUser['role'], string> = { ADMIN: 'Quản trị viên', ANNOTATOR: 'Người gán nhãn', REVIEWER: 'Người duyệt' };

const PAGE_SIZE = 20;
const groupStorageKey = (projectId: string) => `last-group-id:${projectId}`;
const overviewStorageKey = (projectId: string) => `last-overview:${projectId}`;

function readStoredOverview(projectId: string): HomeOverview {
  try {
    const stored = localStorage.getItem(overviewStorageKey(projectId));
    return stored === 'REVIEW' || stored === 'DONE' ? stored : 'groups';
  } catch { return 'groups'; }
}

function storeOverview(projectId: string, overview: HomeOverview) {
  try {
    if (overview === 'groups') localStorage.removeItem(overviewStorageKey(projectId));
    else localStorage.setItem(overviewStorageKey(projectId), overview);
  } catch { /* chế độ riêng tư */ }
}

function filterCount(group: FileGroupSummary | undefined, filter: Filter): number | undefined {
  if (!group) return undefined;
  if (filter === 'TODO') return group.unstarted + group.draft;
  if (filter === 'DRAFT') return group.draft;
  if (filter === 'REVIEW') return group.review;
  if (filter === 'DONE') return group.done;
  if (filter === 'LOCKED') return group.locked;
  return group.total;
}

function readStoredGroup(projectId: string): string | null {
  try { return localStorage.getItem(groupStorageKey(projectId)); } catch { return null; }
}

function storeGroup(projectId: string, groupId: string | null) {
  try {
    if (groupId) localStorage.setItem(groupStorageKey(projectId), groupId);
    else localStorage.removeItem(groupStorageKey(projectId));
  } catch { /* chế độ riêng tư */ }
}

export default function Dashboard({ user }: { user: CurrentUser }) {
  const router = useRouter();
  const isAdmin = user.role === 'ADMIN';
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [projectsLoaded, setProjectsLoaded] = useState(false);
  const [projectId, setProjectId] = useState('');
  const [view, setView] = useState<View>('groups');
  const [groups, setGroups] = useState<FileGroupSummary[]>([]);
  const [ungrouped, setUngrouped] = useState(0);
  const [groupsLoading, setGroupsLoading] = useState(true);
  const [groupsError, setGroupsError] = useState('');
  const [groupMessage, setGroupMessage] = useState('');
  const [groupId, setGroupId] = useState<string | null>(null);
  const [files, setFiles] = useState<FileListItem[]>([]);
  const [page, setPage] = useState(1);
  const [totalFiles, setTotalFiles] = useState(0);
  const [filter, setFilter] = useState<Filter>('ALL');
  const [overview, setOverview] = useState<HomeOverview>('groups');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [filesLoading, setFilesLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [openingId, setOpeningId] = useState('');
  const [findingNext, setFindingNext] = useState(false);
  const [versionFile, setVersionFile] = useState<FileListItem | null>(null);
  const [assignGroup, setAssignGroup] = useState<FileGroupSummary | null>(null);
  const fileScope = JSON.stringify([projectId, groupId, page, filter, overview, deferredSearch.trim()]);
  const [loadedFileScope, setLoadedFileScope] = useState('');
  const [selection, setSelection] = useState({ scope: '', ids: new Set<string>() });
  const [savingAssignment, setSavingAssignment] = useState<'assign' | 'unassign' | null>(null);
  const [assignmentNotice, setAssignmentNotice] = useState({ scope: '', text: '', error: false });
  const [assignmentRevision, setAssignmentRevision] = useState(0);
  const [projectAction, setProjectAction] = useState('');
  const [projectMessage, setProjectMessage] = useState('');
  const [driveUrl, setDriveUrl] = useState('');
  const [googleDriveStatus, setGoogleDriveStatus] = useState<GoogleDriveConnectionStatus>({
    configured: false,
    connected: false,
  });
  const lastFileScope = useRef('');
  const fileRequestRef = useRef(0);
  const groupRequestRef = useRef(0);

  const loadProjects = useCallback(async () => {
    const result = await getProjects();
    setProjects(result);
    setProjectsLoaded(true);
    if (result.length === 0) {
      setProjectId('');
      setGroups([]);
      setUngrouped(0);
      setGroupsLoading(false);
      return;
    }
    setProjectId((current) => {
      if (current && result.some((project) => project.id === current)) return current;
      const remembered = localStorage.getItem('last-project-id');
      return remembered && result.some((project) => project.id === remembered) ? remembered : result[0]?.id || '';
    });
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void Promise.all([loadProjects(), getGoogleDriveConnectionStatus().then(setGoogleDriveStatus)])
        .catch(() => router.replace('/login'));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadProjects, router]);

  const loadGroups = useCallback(async (silent = false) => {
    const requestId = ++groupRequestRef.current;
    if (!projectId) return;
    if (!silent) setGroupsLoading(true);
    try {
      const result = await getGroups(projectId);
      if (requestId !== groupRequestRef.current) return;
      setGroups(result.groups);
      setUngrouped(result.ungrouped);
      setGroupsError('');
      // Nhóm nhớ từ lần trước có thể đã bị bỏ giao hoặc không còn ảnh chưa phân nhóm.
      setGroupId((current) => {
        if (!current) return current;
        const exists = current === UNGROUPED_GROUP_ID ? result.ungrouped > 0 : result.groups.some((group) => group.id === current);
        return exists ? current : null;
      });
    } catch {
      if (requestId === groupRequestRef.current) setGroupsError('Không tải được danh sách nhóm. Hãy bấm Làm mới để thử lại.');
    } finally {
      if (requestId === groupRequestRef.current) setGroupsLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    if (!projectId) return;
    localStorage.setItem('last-project-id', projectId);
    // Về từ editor thì mở lại đúng nhóm đang làm.
    const timer = window.setTimeout(() => {
      setGroupId(readStoredGroup(projectId));
      setOverview(readStoredOverview(projectId));
      void loadGroups();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadGroups, projectId]);

  const loadFiles = useCallback(async (silent = false) => {
    const requestId = ++fileRequestRef.current;
    // Trang tổng quan "Theo nhóm" chỉ cần danh sách ảnh khi đang tìm kiếm; tab Cần review / Hoàn thành luôn cần.
    const params = projectId ? fileQueryParams({ groupId, filter, overview, page, pageSize: PAGE_SIZE, search: deferredSearch }) : null;
    if (!params) {
      setFiles([]);
      setTotalFiles(0);
      setFilesLoading(false);
      return;
    }
    if (!silent) setFilesLoading(true);
    try {
      const result = await getFiles(projectId, params);
      if (requestId !== fileRequestRef.current) return;
      setFiles(result.items);
      setTotalFiles(result.total);
      setLoadedFileScope(fileScope);
      setMessage('');
    } catch {
      if (requestId !== fileRequestRef.current) return;
      setLoadedFileScope('');
      setFiles([]);
      setTotalFiles(0);
      setMessage('Không tải được danh sách ảnh. Hãy bấm Làm mới để thử lại.');
    } finally {
      if (requestId === fileRequestRef.current) setFilesLoading(false);
    }
  }, [deferredSearch, fileScope, filter, groupId, overview, page, projectId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const sameList = lastFileScope.current === fileScope;
      if (!sameList) setSelection({ scope: fileScope, ids: new Set() });
      lastFileScope.current = fileScope;
      void loadFiles(sameList);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadFiles, fileScope, assignmentRevision]);

  const pageCount = Math.max(1, Math.ceil(totalFiles / PAGE_SIZE));

  const changeProject = (id: string) => {
    setProjectId(id);
    setGroupId(null);
    setGroups([]);
    setUngrouped(0);
    setGroupsLoading(true);
    setPage(1);
    setFilter('ALL');
    setOverview('groups');
    setSearch('');
    setGroupMessage('');
    setProjectMessage('');
  };

  const changeOverview = (next: HomeOverview) => {
    setOverview(next);
    setPage(1);
    setMessage('');
    storeOverview(projectId, next);
  };

  const openGroup = (id: string) => {
    setGroupId(id);
    setPage(1);
    setFilter('ALL');
    setSearch('');
    setMessage('');
    setGroupMessage('');
    storeGroup(projectId, id);
    window.scrollTo({ top: 0 });
  };

  const closeGroup = () => {
    setGroupId(null);
    setPage(1);
    setFilter('ALL');
    setSearch('');
    setMessage('');
    storeGroup(projectId, null);
  };

  const openFile = (file: FileListItem) => {
    if (!navigator.onLine) {
      setMessage('Bạn đang ngoại tuyến. Hãy kết nối lại trước khi mở tệp khác.');
      return;
    }
    if (file.assetState === 'ERROR') return;
    setOpeningId(file.id);
    router.push(`/editor/${file.id}`);
  };

  /** Ảnh chưa xong đầu tiên của nhóm mà không ai đang mở. */
  const openNextInGroup = async () => {
    if (!groupId) return;
    setFindingNext(true);
    setMessage('');
    try {
      const result = await getFiles(projectId, {
        groupId, annotationState: 'UNSTARTED,DRAFT', lockState: 'AVAILABLE', assignedTo: 'next', pageSize: '1',
      });
      const next = result.items[0];
      if (next) openFile(next);
      else setMessage('Nhóm không còn ảnh cần làm đang trống: các ảnh còn lại đã nộp hoặc hoàn thành, đang được người khác mở hoặc đã giao riêng cho người khác.');
    } catch {
      setMessage('Không tìm được ảnh tiếp theo. Hãy thử lại.');
    } finally {
      setFindingNext(false);
    }
  };

  const runProjectAction = async (key: string, action: () => Promise<void>) => {
    setProjectAction(key);
    setProjectMessage('');
    setDriveUrl('');
    try {
      await action();
    } catch (error) {
      setProjectMessage((error as { message?: string }).message || 'Thao tác không thành công.');
    } finally {
      setProjectAction('');
    }
  };

  const autoGroup = async () => {
    setProjectAction('auto-group');
    setGroupMessage('');
    try {
      const result = await autoGroupProject(projectId);
      setGroupMessage(`Đã xếp ${result.filesGrouped} ảnh vào nhóm${result.groupsCreated ? `, tạo mới ${result.groupsCreated} nhóm` : ''}.${
        result.skipped ? ` ${result.skipped} ảnh không đoán được nhóm từ tên nên vẫn ở mục Chưa phân nhóm.` : ''}`);
      await loadGroups(true);
      if (groupId === UNGROUPED_GROUP_ID) await loadFiles(true);
    } catch (error) {
      setGroupMessage((error as { message?: string }).message || 'Không chia nhóm được.');
    } finally {
      setProjectAction('');
    }
  };

  const refresh = () => void Promise.all([loadGroups(true), loadFiles()]);

  const selectedProject = projects.find((project) => project.id === projectId);
  const activeGroup = groupId && groupId !== UNGROUPED_GROUP_ID ? groups.find((group) => group.id === groupId) : undefined;
  const groupTitle = groupId === UNGROUPED_GROUP_ID ? 'Chưa phân nhóm' : activeGroup?.name ?? 'Đang tải nhóm…';
  const groupComplete = Boolean(activeGroup && activeGroup.total > 0 && activeGroup.done === activeGroup.total);
  const totals = groups.reduce((sum, group) => ({ total: sum.total + group.total, done: sum.done + group.done, review: sum.review + group.review }), { total: 0, done: 0, review: 0 });
  // "Theo nhóm" đếm số nhóm; hai tab trạng thái đếm số ảnh (tên tab nói rõ đơn vị qua aria-label).
  const overviewCount = (value: HomeOverview) => (value === 'REVIEW' ? totals.review : value === 'DONE' ? totals.done : groups.length);
  const overviewCountLabel = (value: HomeOverview, count: number) => (value === 'groups' ? `${count} nhóm` : `${count} ảnh`);
  // Người được giao cả nhóm, tra theo nhóm của ảnh (chỉ ADMIN có dữ liệu): thẻ ảnh hiện cả hai nguồn phân công.
  const groupAssignees = new Map<string, Person[]>(groups.map((group) => [group.id, group.assignees]));
  const searching = Boolean(search.trim());
  // Giao riêng từng ảnh: ADMIN, trong danh sách ảnh của một nhóm (ảnh chưa phân nhóm không giao riêng được).
  const fileAssigning = isAdmin && Boolean(activeGroup);
  const listReady = !filesLoading && loadedFileScope === fileScope && search.trim() === deferredSearch.trim();
  const visibleSelection = files.filter((file) => selection.scope === fileScope && selection.ids.has(file.id));
  const assignmentDisabled = !listReady || savingAssignment !== null;
  const selectFiles = (ids: string[]) => setSelection({ scope: fileScope, ids: new Set(ids) });
  const toggleFileSelection = (fileId: string) => {
    const next = new Set(visibleSelection.map((file) => file.id));
    if (next.has(fileId)) next.delete(fileId); else next.add(fileId);
    selectFiles([...next]);
  };

  const saveAssignment = async (fileIds: string[], target: string | null) => {
    if (assignmentDisabled || !fileIds.length) return;
    setSavingAssignment(target ? 'assign' : 'unassign');
    setAssignmentNotice({ scope: fileScope, text: '', error: false });
    try {
      const { updated, assignee } = await setFileAssignee(projectId, fileIds, target);
      const changed = new Set(fileIds);
      setFiles((current) => current.map((file) => changed.has(file.id) ? { ...file, assignment: assignee ?? undefined } : file));
      setSelection((current) => current.scope === fileScope
        ? { scope: fileScope, ids: new Set([...current.ids].filter((id) => !changed.has(id))) } : current);
      const text = assignee ? `Đã giao ${updated} ảnh cho ${assignee.displayName}.` : `Đã bỏ giao riêng ${updated} ảnh.`;
      setAssignmentNotice({ scope: fileScope, text, error: false });
      setAssignmentRevision((current) => current + 1);
      // Thẻ nhóm đếm số ảnh giao riêng của từng người (2026-11-28): đọc lại cho khớp.
      void loadGroups(true);
    } catch (error) {
      setAssignmentNotice({ scope: fileScope, text: (error as { message?: string }).message || 'Không lưu được phân công ảnh.', error: true });
    } finally {
      setSavingAssignment(null);
    }
  };

  const fileList = (
    <>
      {message ? <p role="status" aria-live="polite" className="notice warning">{message}</p> : null}
      {/* Thanh giao riêng chỉ hiện khi đã chọn ảnh (2026-12-01); trước đó chỉ một dòng gợi ý + Chọn cả trang. */}
      {fileAssigning && !visibleSelection.length && files.length && !filesLoading ? (
        <div className="file-select-entry">
          <span>Đánh dấu ô ở góc ảnh để giao riêng.</span>
          <button className="button ghost" type="button" disabled={assignmentDisabled}
            onClick={() => selectFiles(files.map((file) => file.id))}>Chọn cả trang</button>
        </div>
      ) : null}
      {isAdmin && assignmentNotice.scope === fileScope && assignmentNotice.text ? (
        <p role={assignmentNotice.error ? 'alert' : 'status'} className={`notice ${assignmentNotice.error ? 'warning' : ''}`}>{assignmentNotice.text}</p>
      ) : null}
      <section className="file-grid" aria-busy={filesLoading} aria-label="Danh sách ảnh">
        {filesLoading ? Array.from({ length: 8 }, (_, index) => <div className="file-card skeleton" key={index} />) : null}
        {!filesLoading && files.map((file) => (
          <FileCard key={file.id} file={file} userId={user.id} isAdmin={isAdmin} showGroup={!groupId} opening={openingId === file.id}
            groupAssignees={file.group ? groupAssignees.get(file.group.id) ?? [] : []}
            selectable={fileAssigning} selected={selection.scope === fileScope && selection.ids.has(file.id)}
            assignmentDisabled={assignmentDisabled} onToggleSelect={() => toggleFileSelection(file.id)}
            onUnassign={() => void saveAssignment([file.id], null)}
            onOpen={() => openFile(file)} onVersions={() => setVersionFile(file)} />
        ))}
      </section>
      {fileAssigning && visibleSelection.length ? (
        <FileAssignBar files={files} selected={visibleSelection} disabled={assignmentDisabled} saving={savingAssignment}
          onSelect={selectFiles} onSave={saveAssignment} />
      ) : null}
      {!filesLoading && !files.length && !message ? (
        <p className="empty-inline">{searching ? 'Không có ảnh nào khớp tên đã nhập.' : 'Không có ảnh nào ở mục này.'}</p>
      ) : null}
      {!filesLoading && totalFiles > PAGE_SIZE ? (
        <nav className="dashboard-pagination" aria-label="Phân trang danh sách ảnh">
          <button className="button ghost" type="button" disabled={page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))}>Trang trước</button>
          <span>Trang <strong>{page}</strong> / {pageCount} · {totalFiles} ảnh</span>
          <button className="button ghost" type="button" disabled={page >= pageCount} onClick={() => setPage((current) => Math.min(pageCount, current + 1))}>Trang sau</button>
        </nav>
      ) : null}
    </>
  );

  return (
    <main className="dashboard-shell">
      <header className="app-header">
        <div className="dashboard-brand">
          <span className="app-logo" aria-hidden="true">A</span>
          <div>
            <p className="eyebrow">Bitter Melon Lab</p>
            <h1>Gán nhãn vân khổ qua</h1>
          </div>
        </div>
        <div className="header-user">
          <span className="avatar">{user.displayName.slice(0, 1).toUpperCase()}</span>
          <div><strong>{user.displayName}</strong><small>{roleLabels[user.role] ?? user.role}</small></div>
          <button className="button ghost" onClick={async () => { await logout(); router.replace('/login'); router.refresh(); }}>Đăng xuất</button>
        </div>
      </header>

      {projects.length ? (
        <section className="project-bar panel" aria-label="Dự án đang làm">
          <label className="project-select">
            <span>Dự án</span>
            {projects.length > 1 ? (
              <select name="project" autoComplete="off" value={projectId} onChange={(event) => changeProject(event.target.value)}>
                {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
              </select>
            ) : <strong className="project-name">{selectedProject?.name}</strong>}
          </label>
          <div className="project-progress">
            <div className="progress-label">
              <span>{isAdmin ? 'Tiến độ dự án' : 'Tiến độ phần được giao'}</span>
              <strong>{totals.done}/{totals.total} ảnh hoàn thành</strong>
            </div>
            <ProgressBar done={totals.done} review={totals.review} total={totals.total} label="Tiến độ dự án" />
            <ProgressLegend done={totals.done} review={totals.review} extra={isAdmin && ungrouped ? `${ungrouped} ảnh chưa phân nhóm` : undefined} />
          </div>
          <button className="button ghost refresh-button" type="button" disabled={groupsLoading || filesLoading || !projectId} onClick={refresh}>
            <span aria-hidden="true">↻</span> {groupsLoading || filesLoading ? 'Đang tải…' : 'Làm mới'}
          </button>
        </section>
      ) : null}

      {isAdmin ? (
        <nav className="view-tabs" aria-label="Chế độ xem">
          {views.map((item) => (
            <button key={item.value} type="button" className={view === item.value ? 'active' : ''} aria-current={view === item.value ? 'page' : undefined}
              onClick={() => {
                setView(item.value);
                // Vừa nhập dữ liệu hoặc tạo dự án ở tab khác: số liệu nhóm cần đọc lại.
                if ((item.value === 'groups' || item.value === 'progress') && item.value !== view) void loadGroups(true);
              }}>{item.label}</button>
          ))}
        </nav>
      ) : null}

      {view === 'groups' && projectsLoaded && !projects.length ? (
        <div className="empty-state panel">
          {isAdmin ? <>
            <h2>Chưa có dự án</h2>
            <p>Tải thư mục ảnh lên ở tab Nhập dữ liệu, hoặc kết nối manifest có sẵn ở tab Quản trị.</p>
            <button className="button primary" type="button" onClick={() => setView('import')}>Nhập dữ liệu</button>
          </> : <>
            <h2>Bạn chưa được giao ảnh nào</h2>
            <p>Quản trị viên sẽ giao cho bạn cả nhóm ảnh hoặc từng ảnh. Sau khi được giao, tải lại trang.</p>
          </>}
        </div>
      ) : null}

      {view === 'groups' && projects.length && !groupId ? (
        <section className="groups-section" aria-labelledby="groups-title">
          <div className="section-row">
            <div>
              <h2 id="groups-title">{isAdmin ? 'Nhóm ảnh trong dự án' : 'Việc của tôi'}</h2>
              <p className="section-hint">{overview === 'groups'
                ? isAdmin ? 'Chọn một nhóm để xem danh sách ảnh cần làm.' : 'Các nhóm có ảnh được giao cho bạn, cả nhóm hoặc từng ảnh. Chọn một nhóm để xem ảnh cần làm.'
                : overview === 'REVIEW' ? 'Ảnh đã nộp, đang chờ duyệt, trong mọi nhóm bạn được xem.'
                : 'Ảnh đã duyệt Đạt trong mọi nhóm bạn được xem. Bấm Review để xem mà không đổi trạng thái.'}</p>
            </div>
            <label className="search-field">
              <span>{overview === 'groups' ? 'Tìm ảnh trong mọi nhóm' : `Tìm trong ${overview === 'REVIEW' ? 'Cần review' : 'Hoàn thành'}`}</span>
              <input name="file-search" type="search" autoComplete="off" spellCheck={false} value={search}
                onChange={(event) => { setPage(1); setSearch(event.target.value); }} placeholder={searchPlaceholder({ groupId: null, filter, overview })} />
            </label>
          </div>
          {groupMessage ? <p role="status" aria-live="polite" className="notice">{groupMessage}</p> : null}
          {groupsError ? <p role="status" aria-live="polite" className="notice warning">{groupsError}</p> : null}
          <nav className="filter-tabs overview-tabs" aria-label="Xem theo nhóm hoặc theo trạng thái">
            {overviews.map((item) => {
              const count = overviewCount(item.value);
              return (
                <button key={item.value} type="button" className={overview === item.value ? 'active' : ''} aria-pressed={overview === item.value}
                  aria-label={`${item.label}, ${overviewCountLabel(item.value, count)}`} onClick={() => changeOverview(item.value)}>
                  {item.label}<span className="filter-count" aria-hidden="true">{count}</span>
                </button>
              );
            })}
          </nav>
          {searching || overview !== 'groups' ? fileList : (
            <>
              <div className="group-grid" aria-busy={groupsLoading}>
                {groupsLoading && !groups.length ? Array.from({ length: 4 }, (_, index) => <div className="group-card skeleton" key={index} />) : null}
                {groups.map((group) => (
                  <GroupCard key={group.id} group={group} isAdmin={isAdmin} onOpen={() => openGroup(group.id)} onAssign={() => setAssignGroup(group)} />
                ))}
                {isAdmin && ungrouped ? (
                  <article className="group-card ungrouped">
                    <div className="group-card-head"><h3>Chưa phân nhóm</h3><span className="group-count">{ungrouped} ảnh</span></div>
                    <p>Ảnh chưa thuộc nhóm nào nên người gán nhãn chưa thấy. Có thể chia theo tên ảnh (8582_01 → nhóm 8582).</p>
                    <div className="group-actions">
                      <button className="button primary" type="button" disabled={projectAction !== ''} onClick={() => void autoGroup()}>
                        {projectAction === 'auto-group' ? 'Đang chia nhóm…' : 'Tự động chia nhóm'}
                      </button>
                      <button className="button ghost" type="button" onClick={() => openGroup(UNGROUPED_GROUP_ID)}>Xem ảnh</button>
                    </div>
                  </article>
                ) : null}
              </div>
              {!groupsLoading && !groupsError && !groups.length && !ungrouped ? (
                <div className="empty-state panel">
                  {isAdmin ? <>
                    <h2>Dự án chưa có ảnh</h2>
                    <p>Tải thư mục ảnh lên ở tab Nhập dữ liệu; mỗi thư mục con sẽ thành một nhóm.</p>
                    <button className="button primary" type="button" onClick={() => setView('import')}>Nhập dữ liệu</button>
                  </> : <>
                    <h2>Chưa có ảnh nào trong dự án này</h2>
                    <p>Quản trị viên chưa giao cho bạn nhóm ảnh hay từng ảnh nào của dự án này.</p>
                  </>}
                </div>
              ) : null}
            </>
          )}
        </section>
      ) : null}

      {view === 'groups' && groupId ? (
        <section className="group-detail" aria-labelledby="group-title">
          <nav className="breadcrumb" aria-label="Đường dẫn">
            <button type="button" className="link-button" onClick={closeGroup}><span aria-hidden="true">←</span> Tất cả nhóm</button>
            <span aria-hidden="true">/</span>
            <span aria-current="page">{groupTitle}</span>
          </nav>
          <div className="group-hero panel">
            <div className="group-hero-main">
              <h2 id="group-title">{groupTitle}</h2>
              {activeGroup ? <>
                <p>{activeGroup.done}/{activeGroup.total} ảnh hoàn thành{activeGroup.locked ? ` · ${activeGroup.locked} ảnh đang được mở` : ''}</p>
                <ProgressBar done={activeGroup.done} review={activeGroup.review} total={activeGroup.total} label={`Tiến độ nhóm ${activeGroup.name}`} />
                <ProgressLegend done={activeGroup.done} review={activeGroup.review} />
                {isAdmin ? <GroupAssignmentSummary group={activeGroup} /> : null}
              </> : groupId === UNGROUPED_GROUP_ID
                ? <p>{ungrouped} ảnh chưa thuộc nhóm nào. Chỉ quản trị viên thấy các ảnh này.</p>
                : <p>Đang tải thông tin nhóm…</p>}
            </div>
            <div className="group-hero-actions">
              {activeGroup ? (
                <button className="button primary" type="button" disabled={findingNext || groupComplete || !activeGroup.total} onClick={() => void openNextInGroup()}>
                  {findingNext ? 'Đang tìm…' : groupComplete ? 'Nhóm đã hoàn thành' : !activeGroup.total ? 'Nhóm chưa có ảnh' : 'Làm ảnh tiếp theo →'}
                </button>
              ) : null}
              {isAdmin && activeGroup ? <button className="button ghost" type="button" onClick={() => setAssignGroup(activeGroup)}>Phân công nhóm</button> : null}
              {isAdmin && groupId === UNGROUPED_GROUP_ID ? (
                <button className="button primary" type="button" disabled={projectAction !== ''} onClick={() => void autoGroup()}>
                  {projectAction === 'auto-group' ? 'Đang chia nhóm…' : 'Tự động chia nhóm theo tên ảnh'}
                </button>
              ) : null}
            </div>
          </div>
          {groupMessage ? <p role="status" aria-live="polite" className="notice">{groupMessage}</p> : null}
          <div className="list-controls">
            <label className="search-field">
              <span>Tìm trong nhóm</span>
              <input name="group-file-search" type="search" autoComplete="off" spellCheck={false} value={search}
                onChange={(event) => { setPage(1); setSearch(event.target.value); }} placeholder={searchPlaceholder({ groupId, filter, overview })} />
            </label>
            <nav className="filter-tabs" aria-label="Lọc ảnh trong nhóm">
              {filters.map((item) => {
                const count = filterCount(activeGroup, item.value);
                return (
                  <button key={item.value} type="button" className={filter === item.value ? 'active' : ''} aria-pressed={filter === item.value}
                    onClick={() => { setPage(1); setFilter(item.value); }}>
                    {item.label}{count === undefined ? null : <span className="filter-count">{count}</span>}
                  </button>
                );
              })}
            </nav>
          </div>
          {fileList}
        </section>
      ) : null}

      {view === 'groups' && selectedProject && !groupId ? (
        <section className="project-data-actions panel" aria-label="Đồng bộ và xuất dữ liệu">
          <div>
            <p className="eyebrow">Dữ liệu dự án</p>
            <strong>{selectedProject.name}</strong>
            <small>Bấm Cập nhật Drive để gửi bản nháp và bản hoàn thành đã lưu server, gồm mask và point u vấu.</small>
            <small>
              Google Drive: {googleDriveStatus.connected ? 'Đã kết nối' : 'Chưa kết nối'}
              {googleDriveStatus.connected && googleDriveStatus.accountEmail ? ` · ${googleDriveStatus.accountEmail}` : ''}
            </small>
            {!googleDriveStatus.connected && !isAdmin ? (
              <small>Google Drive chưa được quản trị viên kết nối.</small>
            ) : null}
          </div>
          <div className="project-action-buttons">
            {isAdmin && !googleDriveStatus.connected ? (
              googleDriveStatus.configured
                ? <a className="button ghost download-button" href="/api/google/connect">Kết nối Google Drive</a>
                : <button className="button ghost" disabled>Kết nối Google Drive</button>
            ) : null}
            {isAdmin && googleDriveStatus.connected ? (
              <button className="button ghost" disabled={projectAction !== ''} onClick={() => void runProjectAction('disconnect-drive', async () => {
                await disconnectGoogleDrive();
                setGoogleDriveStatus((current) => ({ ...current, connected: false, accountEmail: null }));
                setProjectMessage('Đã ngắt kết nối Google Drive.');
              })}>{projectAction === 'disconnect-drive' ? 'Đang ngắt…' : 'Ngắt kết nối'}</button>
            ) : null}
            {isAdmin && selectedProject.driveFolderId ? (
              <button className="button secondary" disabled={projectAction !== ''} onClick={() => void runProjectAction('source', async () => {
                const result = await syncProject(projectId);
                setProjectMessage(`Đã đọc manifest nguồn: thêm ${result.added}, cập nhật ${result.updated}, lỗi ${result.missing}.`);
                await Promise.all([loadProjects(), loadGroups(true)]);
              })}>{projectAction === 'source' ? 'Đang đồng bộ…' : 'Đồng bộ nguồn'}</button>
            ) : null}
            <button className="button primary" disabled={projectAction !== '' || !googleDriveStatus.connected} onClick={() => void runProjectAction('drive', async () => {
              const result = await exportProject(projectId);
              setProjectMessage(result.errors.length
                ? `Drive chưa đồng bộ đầy đủ: ${result.errors.map((error) => `${error.id}: ${error.message}`).join('; ')}`
                : `Drive: cập nhật ${result.updated} tệp, ${result.skipped} tệp không đổi. Tổng ${result.exported} tệp đã lưu server. Kiểm tra point trong wart-points.jsonl.`);
              setDriveUrl(result.driveFolderUrl);
            })}>{projectAction === 'drive' ? 'Đang cập nhật…' : 'Cập nhật Drive'}</button>
            <a className="button ghost download-button" href={projectExportDownloadUrl(projectId)} download>Tải ZIP về máy</a>
            <button className="button ghost download-button" type="button" disabled={projectAction !== ''}
              title="Chỉ ảnh Hoàn thành (đã duyệt Đạt) trong các nhóm có quyền xem: ảnh gốc, polygon và COCO JSON"
              onClick={() => void runProjectAction('completed', async () => {
                const { blob, filename } = await getCompletedProjectExport(projectId);
                const url = URL.createObjectURL(blob);
                const link = document.createElement('a');
                link.href = url;
                link.download = filename;
                document.body.appendChild(link);
                link.click();
                link.remove();
                window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
                setProjectMessage('Đã tạo ZIP ảnh hoàn tất: ảnh gốc, polygon và COCO JSON.');
              })}>{projectAction === 'completed' ? 'Đang tạo ZIP…' : 'Tải ảnh hoàn tất'}</button>
          </div>
        </section>
      ) : null}

      {projectMessage && view === 'groups' && !groupId ? <p role="status" aria-live="polite" className="notice project-action-notice">
        {projectMessage}{driveUrl ? <> <a href={driveUrl} target="_blank" rel="noreferrer">Mở thư mục Drive</a></> : null}
      </p> : null}

      {isAdmin && view === 'import' ? (
        <DatasetImport projects={projects} currentProjectId={projectId} onProjectsChanged={loadProjects}
          onOpenProject={(id) => {
            setView('groups');
            if (id !== projectId) changeProject(id);
            else { closeGroup(); void loadGroups(); }
          }} />
      ) : null}
      {isAdmin && view === 'progress' && projectId ? (
        <ProgressBoard projectId={projectId} groups={groups} groupsLoading={groupsLoading} ungrouped={ungrouped}
          onRefreshGroups={() => void loadGroups(true)}
          onGoAssign={() => { setView('groups'); closeGroup(); }}
          onOpenGroup={(id) => { setView('groups'); openGroup(id); }} />
      ) : null}
      {isAdmin && view === 'admin' ? <AdminPanel onChanged={loadProjects} /> : null}

      {isAdmin && versionFile ? <FileVersions key={versionFile.id} fileId={versionFile.id} name={versionFile.externalKey} onClose={() => setVersionFile(null)} onActivated={() => void loadFiles(true)} /> : null}
      {isAdmin && assignGroup ? (
        <GroupAssignDialog key={assignGroup.id} projectId={projectId} group={assignGroup} onClose={() => setAssignGroup(null)}
          onSaved={(assignees) => {
            setGroups((current) => current.map((group) => (group.id === assignGroup.id ? { ...group, assignees } : group)));
            setGroupMessage(assignees.length
              ? `Đã giao nhóm ${assignGroup.name} cho ${assignees.map((assignee) => assignee.displayName).join(', ')}.`
              : assignGroup.frameAssignees?.length
                ? `Nhóm ${assignGroup.name} không còn giao cả nhóm cho ai; các ảnh giao riêng giữ nguyên.`
                : `Nhóm ${assignGroup.name} hiện không giao cho ai.`);
            setAssignGroup(null);
          }} />
      ) : null}
    </main>
  );
}

/**
 * Tiến độ hai đoạn (2026-12-01): Hoàn thành (DONE, xanh lá như nhãn trạng thái) rồi Cần review (REVIEW, tím).
 * `aria-valuenow` vẫn là phần trăm Hoàn thành; `aria-valuetext` đọc cả hai số.
 */
function ProgressBar({ done, review = 0, total, label }: { done: number; review?: number; total: number; label: string }) {
  const segments = progressSegments({ done, review, total });
  return (
    <div className="progress-track" role="progressbar"
      aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={segments.done} aria-valuetext={segments.text}>
      {segments.done ? <span className="progress-done" style={{ width: `${segments.done}%` }} /> : null}
      {segments.review ? <span className="progress-review" style={{ width: `${segments.review}%` }} /> : null}
    </div>
  );
}

/** Chú thích màu cho thanh tiến độ hai đoạn; `extra` là ghi chú thêm cùng dòng (ví dụ số ảnh chưa phân nhóm). */
function ProgressLegend({ done, review, extra }: { done: number; review: number; extra?: string }) {
  return (
    <p className="progress-legend">
      <span><i className="legend-dot done" aria-hidden="true" />Hoàn thành {done}</span>
      <span><i className="legend-dot review" aria-hidden="true" />Cần review {review}</span>
      {extra ? <span>{extra}</span> : null}
    </p>
  );
}

/**
 * Phân công của một nhóm (ADMIN), gộp hai nguồn (người dùng xác nhận 2026-11-28): người được giao cả nhóm và người được
 * giao riêng ảnh kèm số ảnh. Bỏ giao cả nhóm mà còn ảnh giao riêng thì không còn ghi "Chưa giao cho ai".
 */
function GroupAssignmentSummary({ group }: { group: FileGroupSummary }) {
  const summary = describeGroupAssignment(group);
  if (summary.empty) return <p className="group-assignees empty">Chưa giao cho ai</p>;
  return (
    <dl className="group-assignment">
      <div><dt>Cả nhóm</dt><dd className={group.assignees.length ? '' : 'muted'}>{summary.group}</dd></div>
      {summary.frame ? <div><dt>Giao riêng</dt><dd>{summary.frame}</dd></div> : null}
    </dl>
  );
}

function GroupCard({ group, isAdmin, onOpen, onAssign }: { group: FileGroupSummary; isAdmin: boolean; onOpen(): void; onAssign(): void }) {
  const complete = group.total > 0 && group.done === group.total;
  return (
    <article className={`group-card ${complete ? 'complete' : ''}`}>
      <div className="group-card-head">
        <h3 title={group.name}>{group.name}</h3>
        <span className="group-count">{group.total} ảnh</span>
      </div>
      <ProgressBar done={group.done} review={group.review} total={group.total} label={`Tiến độ nhóm ${group.name}`} />
      {/* Hai ô có chấm màu cũng là chú thích cho hai đoạn của thanh tiến độ. */}
      <dl className="group-stats">
        <div><dt>Chưa làm</dt><dd>{group.unstarted}</dd></div>
        <div><dt>Bản nháp</dt><dd>{group.draft}</dd></div>
        <div><dt>Cần review</dt><dd><i className="legend-dot review" aria-hidden="true" />{group.review}</dd></div>
        <div><dt>Hoàn thành</dt><dd><i className="legend-dot done" aria-hidden="true" />{group.done}</dd></div>
      </dl>
      {group.locked ? <p className="group-live"><span aria-hidden="true" />{group.locked} ảnh đang được mở</p> : null}
      {isAdmin ? <GroupAssignmentSummary group={group} /> : null}
      <div className="group-actions">
        <button className="button primary" type="button" onClick={onOpen}>{complete ? 'Xem nhóm' : 'Mở nhóm'}</button>
        {isAdmin ? <button className="button ghost" type="button" onClick={onAssign}>Phân công nhóm</button> : null}
      </div>
    </article>
  );
}

function FileCard({ file, userId, isAdmin, showGroup, opening, groupAssignees, selectable = false, selected = false, assignmentDisabled, onToggleSelect, onUnassign, onOpen, onVersions }: {
  file: FileListItem; userId: string; isAdmin: boolean; showGroup: boolean; opening: boolean; groupAssignees: Person[];
  selectable?: boolean; selected?: boolean; assignmentDisabled?: boolean; onToggleSelect?(): void; onUnassign?(): void; onOpen(): void; onVersions(): void;
}) {
  // Khóa của chính tài khoản này (tab/thiết bị khác) không chặn sửa: mở ở đây sẽ nhận lại quyền sửa.
  const lockedBySelf = file.lock.state === 'LOCKED' && file.lock.userId === userId;
  const locked = file.lock.state === 'LOCKED' && !lockedBySelf;
  const assetError = file.assetState === 'ERROR';
  const status = assetError
    ? 'Thiếu ảnh nguồn hoặc mặt nạ gợi ý'
    : lockedBySelf
      ? 'Bạn đang mở ở tab hoặc thiết bị khác'
    : file.lock.state === 'LOCKED'
      ? `Đang được ${file.lock.displayName} chỉnh sửa`
      : file.annotationState === 'DONE' ? 'Đã duyệt, hoàn thành' : file.annotationState === 'REVIEW' ? 'Đã nộp, chờ duyệt'
        : file.annotationState === 'DRAFT' ? 'Có bản nháp đã lưu' : 'Sẵn sàng chỉnh sửa';
  const reviewable = file.annotationState === 'REVIEW' && !assetError;
  // Sửa ảnh đã gửi duyệt/đã Hoàn thành rồi lưu sẽ đưa ảnh về Bản nháp (saveDraft); Review thì không đổi gì.
  const editResetsState = file.annotationState === 'DONE' || file.annotationState === 'REVIEW';
  const action = opening ? 'Đang mở…' : locked ? 'Chỉ xem' : lockedBySelf ? 'Sửa tại đây' : file.annotationState === 'DONE' || file.annotationState === 'REVIEW' ? 'Chỉnh sửa lại'
    : file.annotationState === 'DRAFT' ? 'Tiếp tục' : 'Bắt đầu';
  // Ảnh Cần review / Hoàn thành: "Chỉnh sửa lại" không phải nút chính và có cảnh báo hiện sẵn (2026-12-01).
  const editIsPrimary = !reviewable && !editResetsState;
  const editWarning = editResetsState && !locked && !assetError;
  const warningId = `edit-warning-${file.id}`;
  // Người làm (người dùng xác nhận 2026-12-01): ảnh đã làm hiện người lưu/nộp mask gần nhất; ảnh Chưa làm hiện người
  // được giao (giao riêng 2026-11-24 và giao cả nhóm, gộp khi vẽ; quyền vẫn cộng dồn).
  const workers = describeFileWorkers({
    state: file.annotationState, labeledBy: file.labeledBy, frame: file.assignment, group: groupAssignees, viewerId: userId, isAdmin,
  });
  return (
    <article className={`file-card ${locked ? 'locked' : ''} ${selected ? 'selected' : ''}`}>
      <FileThumbnail key={file.thumbnailUrl} file={file} />
      {selectable ? (
        <label className="file-select" title={selected ? 'Bỏ chọn ảnh này' : 'Chọn ảnh này để giao riêng'}>
          <input type="checkbox" checked={selected} disabled={assignmentDisabled} onChange={onToggleSelect} aria-label={`Chọn ${file.externalKey} để giao riêng`} />
        </label>
      ) : null}
      <div className="file-card-body">
        <div className="file-title-row"><h3>{file.externalKey}</h3><StateBadge state={file.annotationState} /></div>
        <p>{status}</p>
        {workers ? (
          <div className="file-assignee">
            <span className={`worker-chip ${workers.tone}`}>{workers.chip}</span>
            {workers.names ? <span className="worker-names">{workers.names}</span> : null}
            {workers.note ? <small className="worker-note">{workers.note}</small> : null}
          </div>
        ) : null}
        {showGroup ? <small>{file.group ? `Nhóm ${file.group.name}` : 'Chưa phân nhóm'}</small> : null}
        <div className="file-card-actions">
          {/* Review trên mọi thẻ (người dùng xác nhận 2026-11-28): trang /review chỉ xem, không xin khóa, không lưu, nên
              không đổi trạng thái; ảnh Cần review kết luận Đạt / Cần sửa ở đó. */}
          {!assetError ? <a className={reviewable ? 'button primary' : 'button ghost'} href={`/review/${file.id}`}
            title={reviewable ? 'Xem mask theo màu duyệt rồi kết luận Đạt / Cần sửa' : 'Chỉ xem, không đổi trạng thái ảnh'}>Review</a> : null}
          <button className={editIsPrimary ? 'button primary' : 'button ghost'} disabled={assetError || opening} onClick={onOpen}
            aria-describedby={editWarning ? warningId : undefined}>{action}</button>
        </div>
        {editWarning ? <p id={warningId} className="file-edit-warning">Lưu bản sửa sẽ đưa ảnh về Bản nháp.</p> : null}
        {/* Thao tác phụ của ADMIN gom vào một hàng gọn (2026-12-01), vẫn bấm được trực tiếp. */}
        {isAdmin ? (
          <div className="file-card-more">
            <button type="button" onClick={onVersions}>Xem / xóa version</button>
            {file.assignment ? (
              <button type="button" disabled={assignmentDisabled} aria-label={`Bỏ giao riêng ${file.externalKey}`} onClick={onUnassign}>Bỏ giao riêng</button>
            ) : null}
          </div>
        ) : null}
      </div>
    </article>
  );
}

function FileThumbnail({ file }: { file: FileListItem }) {
  const [failed, setFailed] = useState(false);
  return <div className="file-preview">
    {file.thumbnailUrl && !failed
      ? <Image src={file.thumbnailUrl} alt={`Ảnh gốc ${file.externalKey}`} width={640} height={400}
          unoptimized loading="lazy" decoding="async" onError={() => setFailed(true)} />
      : <div className="file-preview-fallback"><svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3" /><circle cx="8" cy="8" r="1.5" /><path d="m3 17 6-6 4 4 3-3 5 5" /></svg><span>Chưa có ảnh xem trước</span></div>}
  </div>;
}

function StateBadge({ state }: { state: FileListItem['annotationState'] }) {
  const labels = { UNSTARTED: 'Chưa làm', DRAFT: 'Bản nháp', REVIEW: 'Cần review', DONE: 'Hoàn thành' };
  return <span className={`state-badge ${state.toLowerCase()}`}>{labels[state]}</span>;
}
