import InstallAppButton from "@/pwa/InstallAppButton.jsx";
import { useCallback, useEffect, useRef, useState } from "react";
import { GridViewIcon, ListViewIcon, MoonIcon, MoreIcon, SunIcon } from "@/components/icons";
import { EDITOR_THEMES } from "@/features/digitalTwin/editor/constants/sceneThemes";
import useEditorTheme from "@/features/digitalTwin/editor/store/useEditorTheme";
import Brand from "../components/Brand";
import { AddIcon, ArrowLeftIcon, SearchIcon } from "@/components/icons/actionIcons";
import { navigateTo } from "@/features/customAssets/core/customAssetNavigation";
import { canOpenProjectViewer, createProject, getProjectDetails, openProject, readProjects, removeProject } from "./projectRepository";
import paletteStyles from "../PortalPalette.module.css";
import styles from "./ProjectsPage.module.css";
import { downloadProjectBundle, exportProjectBundle, importProjectBundle } from "./projectBundle";
import { projectApiBase } from "./projectConfigurationApi";
import { listProjectConfigurations } from "./projectListApi";
import { selectProjectList } from "./projectListView";
import { deleteProjectConfiguration } from "./projectDeleteApi";
import ProjectThumbnail from "./ProjectThumbnail";
import ProjectDeleteDialog from "./ProjectDeleteDialog";
import ProjectImportDialog from "./ProjectImportDialog";
import { persistImportedProject } from "./projectPersistence";
import { reportSaveFailure } from "./projectSaveDiagnostics";
import { beginProtectedSave, getNavigationGuard, showProtectedProgress } from "@/navigationGuard.js";
import ProjectViewerLinksDialog from "./ProjectViewerLinksDialog";
import { isTemporaryProject, serveViewerSession } from "./projectSession.js";
import { canUseDeveloperViewer } from "../portalSession.js";
import DesktopServerSettings from "./DesktopServerSettings";

const PROJECT_VIEW_STORAGE_KEY = "digital-twin-projects-view-v1";
const listDateFormat = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", hourCycle: "h23" });

function readProjectView() {
  try { return window.localStorage.getItem(PROJECT_VIEW_STORAGE_KEY) === "grid" ? "grid" : "list"; }
  catch { return "list"; }
}

export default function ProjectsPage() {
  const { theme, toggleTheme } = useEditorTheme();
  const dark = theme === EDITOR_THEMES.DARK;
  const themeLabel = dark ? "라이트 테마로 전환" : "다크 테마로 전환";
  const [result, setResult] = useState({ projects: [], loading: true, error: "" });
  const [serverResult, setServerResult] = useState({ items: [], nextCursor: null, loading: Boolean(projectApiBase), error: "" });
  const [connectionRevision, setConnectionRevision] = useState(0);
  const refreshConnectedProjects = useCallback(() => setConnectionRevision((value) => value + 1), []);
  const [bundleState, setBundleState] = useState({ busy: false, message: "", error: false });
  const [importedProjectId, setImportedProjectId] = useState(null);
  const [viewMode, setViewMode] = useState(readProjectView);
  const [viewerSession] = useState(() => `viewer-session:${crypto.getRandomValues(new Uint32Array(4)).join("-")}`);
  const hasSessionProjects = result.projects.some((project) => project.sessionOnly);
  useEffect(() => {
    if (hasSessionProjects) return serveViewerSession(viewerSession);
  }, [hasSessionProjects, viewerSession]);
  const [searchQuery, setSearchQuery] = useState("");
  const [sortOrder, setSortOrder] = useState("updated-desc");
  const [expandedProjectKey, setExpandedProjectKey] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [linkTarget, setLinkTarget] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const fileInputRef = useRef(null);
  const importBusyRef = useRef(false);
  useEffect(() => {
    const refresh = () => {
      try { setResult({ projects: readProjects().projects, loading: false, error: "" }); }
      catch (error) { setResult({ projects: [], loading: false, error: error.message }); }
    };
    refresh();
    window.addEventListener("storage", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("project-session-changed", refresh);
    return () => { window.removeEventListener("storage", refresh); window.removeEventListener("focus", refresh); window.removeEventListener("project-session-changed", refresh); };
  }, []);
  useEffect(() => {
    if (!projectApiBase) return;
    const controller = new AbortController();
    listProjectConfigurations({ signal: controller.signal })
      .then((page) => { if (!controller.signal.aborted) setServerResult({ items: page.items, nextCursor: page.nextCursor, loading: false, error: "" }); })
      .catch((error) => { if (!controller.signal.aborted) setServerResult((value) => ({ ...value, loading: false, error: error.message })); });
    return () => controller.abort();
  }, [connectionRevision]);

  async function loadMoreProjects() {
    if (!serverResult.nextCursor || serverResult.loading) return;
    setServerResult((value) => ({ ...value, loading: true, error: "" }));
    try {
      const page = await listProjectConfigurations({ cursor: serverResult.nextCursor });
      setServerResult((value) => ({ items: [...value.items, ...page.items.filter((item) => !value.items.some((existing) => existing.projectId === item.projectId))], nextCursor: page.nextCursor, loading: false, error: "" }));
    } catch (error) { setServerResult((value) => ({ ...value, loading: false, error: error.message })); }
  }

  async function enterProject(project = null) {
    if (editingId || importBusyRef.current) return;
    const id = project?.id ?? project?.projectId;
    setEditingId(id ?? "new");
    try {
      if (!project) createProject();
      else if (project.projectId || project.storageMode === "SERVER" && !isTemporaryProject(project) && projectApiBase) {
        const serverId = project.projectId ?? project.serverProjectId ?? id;
        navigateTo(`/editor?project=${encodeURIComponent(serverId)}`);
        return;
      } else openProject(id);
      navigateTo("/editor");
    } catch (error) { setResult((value) => ({ ...value, error: `열지 못했습니다. ${error.message}` })); }
    finally { setEditingId(null); }
  }

  function requestDelete(id, name, serverId = null) {
    setDeleteError("");
    setDeleteTarget({ id, name, serverId, serverDeleted: false });
  }

  async function confirmDelete() {
    if (!deleteTarget || deleteBusy || importBusyRef.current) return;
    const { id, serverId } = deleteTarget;
    let serverDeleted = deleteTarget.serverDeleted;
    setDeleteBusy(true);
    setDeleteError("");
    try {
      // Never discard the browser copy until the server confirms deletion.
      if (serverId && !serverDeleted) {
        await deleteProjectConfiguration(serverId);
        serverDeleted = true;
        setDeleteTarget((target) => ({ ...target, serverDeleted: true }));
      }
      if (serverId) setServerResult((value) => ({ ...value, items: value.items.filter((item) => item.projectId !== serverId) }));
      const localCopies = readProjects().projects.filter((project) => project.id === id
        || serverId && (project.id === serverId || project.serverProjectId === serverId));
      for (const project of localCopies) removeProject(project.id);
      setResult({ projects: readProjects().projects, loading: false, error: "" });
      setDeleteTarget(null);
    } catch (error) {
      setDeleteError(`${serverDeleted ? "서버 삭제는 완료됐지만 이 브라우저의 저장본을 정리하지 못했습니다. 다시 시도하면 로컬 정리만 진행합니다."
        : serverId ? "서버 삭제에 실패했습니다. 로컬 저장본은 유지됩니다." : "로컬 저장본을 삭제하지 못했습니다."} ${error.message}`);
    }
    finally { setDeleteBusy(false); }
  }

  async function exportBundle(project) {
    setBundleState({ busy: true, message: "모델·텍스처와 관심 영역 구성을 묶고 있습니다.", error: false });
    try {
      const blob = await exportProjectBundle(project, { onProgress: (message) => setBundleState({ busy: true, message, error: false }) });
      downloadProjectBundle(blob, project);
      setBundleState({ busy: false, message: "구성과 첨부 파일을 내보냈습니다.", error: false });
    } catch (error) { setBundleState({ busy: false, message: error.message, error: true }); }
  }
  async function importBundle(event) {
    const file = event.target.files?.[0]; event.target.value = "";
    if (!file || importBusyRef.current) return;
    importBusyRef.current = true;
    setBundleState({ busy: true, message: "구성과 첨부 파일을 가져오고 있습니다.", error: false });
    try {
      const localId = await importProjectBundle(file, window.localStorage, { onProgress: (message) => setBundleState({ busy: true, message, error: false }) });
      setResult({ projects: readProjects().projects, loading: false, error: "" });
      setImportedProjectId(localId);
      setSearchQuery("");
      setBundleState({ busy: false, localId, message: "", error: false });
    } catch (error) { setBundleState({ busy: false, message: error.message, error: true }); }
    finally { importBusyRef.current = false; }
  }

  function finishImport(message = "") {
    setBundleState({ busy: false, message, error: false });
    requestAnimationFrame(() => fileInputRef.current?.focus());
  }

  async function saveImportedProject(project) {
    if (getNavigationGuard()) return;
    const guard = beginProtectedSave("가져온 구성을 확인하고 있습니다.");
    try {
      await showProtectedProgress();
      if (!projectApiBase) throw new Error("서버 저장에 연결할 수 없습니다. 프로젝트 API 주소 설정을 확인해 주세요.");
      await persistImportedProject(project.id, undefined, { navigationGuard: guard });
      finishImport("서버에 저장했습니다.");
    } catch (error) {
      reportSaveFailure(error, { localId: project.id, localSaved: false, temporary: true, stage: "서버 저장 준비" });
    } finally { guard.release(); }
  }

  function changeViewMode(mode) {
    setViewMode(mode);
    try { window.localStorage.setItem(PROJECT_VIEW_STORAGE_KEY, mode); }
    catch { /* Keep the selected view for this session when storage is unavailable. */ }
  }

  const projectList = selectProjectList(result.projects, serverResult.items, { query: searchQuery, sort: sortOrder });
  const importTarget = bundleState.localId && result.projects.find((project) => project.id === bundleState.localId);
  const scopeNames = { SITE: "공간·부지", BUILDING: "건물", SINGLE_EQUIPMENT: "단일 설비", MULTI_EQUIPMENT: "다중 설비", CUSTOM: "사용자 정의" };
  const listReady = !result.loading && !serverResult.loading && !serverResult.error && !result.error;

  return <div className={`${paletteStyles.palette} ${styles.page}`} data-theme={theme}>
    <header className={styles.header}>
      <Brand />
      <div className={styles.headerActions}>
        {import.meta.env.MODE === "desktop" && <DesktopServerSettings onConnected={refreshConnectedProjects} />}
        <InstallAppButton />
        {import.meta.env.MODE !== "desktop" && <a href="/" onClick={(event) => { event.preventDefault(); navigateTo("/"); }}><ArrowLeftIcon size={16} />홈으로</a>}
        <button type="button" className={styles.themeToggle} onClick={toggleTheme} aria-label={themeLabel} title={themeLabel}>
          {dark ? <MoonIcon size={18} /> : <SunIcon size={18} />}
        </button>
      </div>
    </header>
    <main className={styles.main}>
      <div className={styles.heading}>
        <div className={styles.title}>
          <h1>프로젝트</h1>
          {(listReady || projectList.total > 0) && <span role="status">
            {searchQuery.trim() && <>검색 결과 {projectList.items.length}개 / </>}{projectList.total}개
          </span>}
        </div>
        <div className={styles.projectActions}>
          <span className={styles.fileLimits} id="bundle-import-format">압축파일 (.zip) 최대 2GiB · JSON 최대 150MB</span>
          <label className={styles.filePicker} data-disabled={bundleState.busy || Boolean(editingId)}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 16V3m-5 5 5-5 5 5M4 15v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5" /></svg>
            <span>{bundleState.busy ? "처리 중…" : "구성 가져오기"}</span>
            <input ref={fileInputRef} className={styles.fileInput} type="file" accept=".zip,.json,application/zip,application/json" aria-label="구성 가져오기" aria-describedby="bundle-import-format" disabled={bundleState.busy || Boolean(editingId)} onChange={importBundle} />
          </label>
          <button type="button" className={styles.createButton} disabled={result.loading || Boolean(editingId) || bundleState.busy} onClick={() => enterProject()}><AddIcon size={16} />{editingId === "new" ? "생성 중…" : "새로 만들기"}</button>
        </div>
      </div>
      {bundleState.message && <p className={styles.notice} role={bundleState.error ? "alert" : "status"}>{bundleState.message}</p>}
      {result.loading ? <p className={styles.notice} role="status">목록을 불러오는 중입니다.</p> : <>
        {result.error && <p className={styles.notice} role="alert">{result.error}</p>}
        {serverResult.error && <p className={styles.notice} role="alert">서버에 저장된 목록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.</p>}
        <section className={styles.register} aria-label="프로젝트 목록">
        <div className={styles.listToolbar}>
          <label className={styles.searchField}><SearchIcon size={16} aria-hidden="true" /><input type="search" aria-label="이름으로 검색" placeholder="이름으로 검색" value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} /></label>
          <div className={styles.listControls}>
            <select aria-label="정렬" value={sortOrder} onChange={(event) => setSortOrder(event.target.value)}>
              <option value="updated-desc">최근 수정순</option>
              <option value="updated-asc">오래된 수정순</option>
              <option value="name-asc">이름 오름차순</option>
              <option value="name-desc">이름 내림차순</option>
            </select>
            <div className={styles.viewToggle} role="group" aria-label="보기 방식">
              <button type="button" aria-label="리스트 보기" title="리스트 보기" aria-pressed={viewMode === "list"} onClick={() => changeViewMode("list")}><ListViewIcon size={17} /></button>
              <button type="button" aria-label="카드 보기" title="카드 보기" aria-pressed={viewMode === "grid"} onClick={() => changeViewMode("grid")}><GridViewIcon size={17} /></button>
            </div>
          </div>
        </div>
        {serverResult.nextCursor && <p className={styles.listHint}>불러온 항목만 검색하고 정렬합니다.</p>}
        {serverResult.loading && !serverResult.nextCursor && <p className={styles.empty} role="status">목록을 불러오는 중입니다.</p>}
        {listReady && !projectList.total && <p className={styles.empty}>등록된 프로젝트가 없습니다.</p>}
        {projectList.total > 0 && !projectList.items.length && !serverResult.loading && <p className={styles.empty}>검색 결과가 없습니다.</p>}
        <div className={styles.grid} data-view={viewMode}>
          {viewMode === "list" && projectList.items.length > 0 && <div className={styles.listColumns} aria-hidden="true">
            <span>프로젝트명</span><span>관측 범위</span><span>저장 위치</span><span>최근 수정</span><span>관리</span>
          </div>}
          {projectList.items.map(({ project, isLocal, key }) => {
            const scopeType = isLocal ? project.layout.observationWorkflow?.scopeType ?? "SITE" : project.scopeType;
            const scope = scopeNames[scopeType] ?? scopeNames.SITE;
            const modified = new Date(isLocal ? project.layout.savedAt : project.updatedAt);
            const details = isLocal ? getProjectDetails(project) : {
              name: project.name,
              thumbnail: project.thumbnailUrl || null,
              modified: Number.isNaN(modified.getTime()) ? "수정일 정보 없음" : modified.toLocaleString("ko-KR", { dateStyle: "medium", timeStyle: "short" }),
            };
            const temporary = isTemporaryProject(project);
            const savedOnServer = !isLocal || (project.storageMode === "SERVER" && !project.pendingSave
              && Boolean(project.serverSavedAt) && project.serverSavedAt === project.layout.savedAt);
            const saveLabel = savedOnServer && !temporary ? "서버" : "임시";
            const localOnly = isLocal && (!projectApiBase || project.storageMode !== "SERVER" || !project.savedRevision);
            const viewerProjectId = isLocal ? localOnly ? project.id : project.serverProjectId ?? project.id : project.projectId;
            const viewerParams = new URLSearchParams({ project: viewerProjectId });
            if (project.sessionOnly && localOnly) viewerParams.set("session", viewerSession);
            const viewerHref = `/viewer?${viewerParams}`;
            const canOpenViewer = canOpenProjectViewer(project);
            const serverProject = isLocal ? serverResult.items.find((item) => item.projectId === (project.serverProjectId ?? project.id) || item.externalProjectId === project.id) : project;
            const deleteServerId = projectApiBase ? serverProject?.projectId ?? project.serverProjectId ?? (project.storageMode === "SERVER" ? project.id : null) : null;
            const expanded = expandedProjectKey === key;
            const toolsId = `project-tools-${key}`;
            return <article key={key} className={styles.card} data-imported={isLocal && project.id === importedProjectId} aria-label={details.name}>
              <ProjectThumbnail key={viewMode} source={details.thumbnail} name={details.name} preview={viewMode === "list"} theme={theme} />
              <div className={styles.cardBody}>
                <div className={styles.cardInfo}>
                  <div className={styles.cardHeading}><h2 title={details.name}>{canOpenViewer && !editingId
                    ? <a className={styles.worldLink} href={viewerHref} target="_blank" rel="noopener" aria-label={`${details.name} 월드 열기 (새 탭)`}>{details.name}</a>
                    : details.name}</h2><span className={styles.status} data-needs-save={temporary}>{saveLabel}</span></div>
                  {temporary && <p className={styles.temporaryNote}>탭을 닫거나 새로고침하기 전에 내보내거나 서버에 저장하세요.</p>}
                  <div className={styles.cardMeta}><span>{scope}</span><span>{Number.isNaN(modified.getTime()) ? details.modified : <>
                    <time dateTime={modified.toISOString()}>{listDateFormat.format(modified)}</time>
                  </>}</span></div>
                </div>
                <div className={styles.cardFooter}>
                  <div className={styles.actions}>
                    <button type="button" disabled={Boolean(editingId)} onClick={() => enterProject(project)}>{editingId === (isLocal ? project.id : project.projectId) ? "여는 중…" : "편집"}</button>
                    <button type="button" className={styles.moreButton} title="더보기" aria-label={`${details.name} 더보기`} aria-expanded={expanded} aria-controls={toolsId} onClick={() => setExpandedProjectKey(expanded ? null : key)}><MoreIcon size={20} /></button>
                  </div>
                  <div id={toolsId} className={styles.secondaryActions} hidden={!expanded} onKeyDown={(event) => { if (event.key === "Escape") { setExpandedProjectKey(null); event.currentTarget.previousElementSibling?.querySelector('[aria-expanded]')?.focus(); } }}>
                    {canOpenViewer && (!project.sessionOnly || !localOnly) && <button type="button" disabled={Boolean(editingId)} onClick={() => setLinkTarget({ id: viewerProjectId, name: details.name, layout: localOnly ? project.layout : null, localOnly })}>관제 화면 링크 공유</button>}
                    {canOpenViewer && canUseDeveloperViewer() && <button type="button" disabled={Boolean(editingId)} onClick={() => window.open(`${viewerHref}&developer=1`, "_blank", "noopener")}>관제 시뮬레이션 열기</button>}
                    {isLocal && <button type="button" disabled={bundleState.busy || Boolean(editingId)} onClick={() => exportBundle(project)}>내보내기</button>}
                    {temporary && <button type="button" disabled={bundleState.busy || Boolean(editingId)} onClick={() => saveImportedProject(project)}>{project.pendingSave ? "서버 저장 재시도" : "서버에 저장"}</button>}
                    {isLocal && project.pendingSave && project.serverProjectId && <button type="button" disabled={bundleState.busy || Boolean(editingId)} onClick={() => enterProject({ projectId: project.serverProjectId })}>서버본 확인</button>}
                    <button type="button" className={styles.danger} aria-label={`${details.name} ${deleteServerId ? "삭제" : "목록에서 제거"}`} disabled={Boolean(editingId)} onClick={() => requestDelete(isLocal ? project.id : project.projectId, details.name, deleteServerId)}>{deleteServerId ? "삭제" : "목록에서 제거"}</button>
                  </div>
                </div>
              </div>
            </article>;
          })}
        </div>
        {serverResult.nextCursor && <button className={styles.loadMore} type="button" disabled={serverResult.loading || Boolean(editingId) || deleteBusy} onClick={loadMoreProjects}>{serverResult.loading ? "불러오는 중…" : "더 보기"}</button>}
        </section>
      </>}
    </main>
    {importTarget && <ProjectImportDialog project={importTarget} onSkip={() => finishImport()}
      onEdit={() => { finishImport(); enterProject(importTarget); }} onSave={() => saveImportedProject(importTarget)} />}
    {deleteTarget && <ProjectDeleteDialog name={deleteTarget.name} serverDelete={Boolean(deleteTarget.serverId)} serverCopy={Boolean(result.projects.find((item) => item.id === deleteTarget.id)?.serverProjectId)} busy={deleteBusy} error={deleteError}
      onCancel={() => { if (!deleteBusy) setDeleteTarget(null); }} onConfirm={confirmDelete} />}
    {linkTarget && <ProjectViewerLinksDialog key={linkTarget.id} projectId={linkTarget.id} name={linkTarget.name}
      layout={linkTarget.layout} localOnly={linkTarget.localOnly} onClose={() => setLinkTarget(null)} />}
  </div>;
}
