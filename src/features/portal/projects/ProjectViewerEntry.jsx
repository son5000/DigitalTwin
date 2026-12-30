import ViewerCommunicationToast from "../viewer/ViewerCommunicationToast.jsx";
import ViewerButtonFeedback from "../viewer/ViewerButtonFeedback.jsx";
import { useEffect, useState } from "react";
import { ChevronDownIcon } from "@/components/icons/actionIcons";
import { LAYOUT_STORAGE_KEY } from "@/features/digitalTwin/editor/model/layoutInitialization";
import { setRuntimeCustomAssets } from "@/features/customAssets/core/customAssetRegistry";
import ViewerLoadingScreen from "../viewer/ViewerLoadingScreen";
import { createViewerLoadingProgress } from "../viewer/viewerLoadingProgress";
import WorldMenu from "../viewer/WorldMenu";
import { readViewerPreferences } from "../viewer/operationsModel.js";
import paletteStyles from "../PortalPalette.module.css";
import portalStyles from "../viewer/ObservationPage.module.css";
import { PROJECT_STORAGE_KEY } from "./projectRepository";
import { getProjectName } from "../../digitalTwin/editor/model/projectMetadata.js";
import { findLocalViewerProject, loadProjectForViewer, localViewerProject } from "./projectViewerLoader";
import ProjectOpenFailure from "./ProjectOpenFailure";
import { receiveViewerSession } from "./projectSession.js";
import viewerStyles from "./ProjectViewerPage.module.css";

export default function ProjectViewerEntry(props) {
  return <ViewerButtonFeedback key={props.projectId}><ViewerCommunicationToast /><ProjectViewerContent {...props} /></ViewerButtonFeedback>;
}
function ProjectViewerContent({ projectId, requestedEquipmentId = null, operationsSection = null, operationsRecord = null }) {
  const sessionParam = new URLSearchParams(window.location.search).get("session");
  const viewerSession = sessionParam?.startsWith("viewer-session:") ? sessionParam : null;
  const [result, setResult] = useState({ loading: true });
  const [theme] = useState(() => readViewerPreferences(projectId).theme ?? "dark");
  const [loading, setLoading] = useState(createViewerLoadingProgress);
  const localImport = result.project?.storageMode === "LOCAL";
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      controller.signal.throwIfAborted();
      if (!viewerSession) return loadProjectForViewer(projectId, controller.signal, window.localStorage, {
        assets: loading.assets,
        configuration(layout) {
          loading.configuration();
          setResult({ loading: true, name: getProjectName(layout), scope: layout.observationWorkflow?.scopeType });
        },
      });
      // Only explicit temporary previews may use the editor's in-memory snapshot.
      const preview = findLocalViewerProject(projectId);
      if (preview?.sessionOnly) return localViewerProject(preview);
      const { project, assets } = await receiveViewerSession(viewerSession, projectId, controller.signal);
      if (assets.custom.length) setRuntimeCustomAssets(assets.custom, { merge: true });
      return localViewerProject(project);
    }
    // Fetch the revision while the browser loads the 3D scene code.
    Promise.all([Promise.resolve().then(load), import("./ProjectViewerPage.jsx")])
      .then(([project, world]) => {
        if (!controller.signal.aborted) setResult({ project, World: world.default });
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        controller.abort();
        setResult({ error });
      });
    const onPageHide = (event) => { if (!event.persisted) controller.abort(); };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      controller.abort();
    };
  }, [projectId, viewerSession, loading]);
  useEffect(() => {
    if (!localImport) return;
    let timer;
    function refresh(event) {
      if (event.type === "digital-twin-roi-change") {
        if (event.detail?.projectId !== findLocalViewerProject(projectId)?.id) return;
      } else if (![LAYOUT_STORAGE_KEY, PROJECT_STORAGE_KEY].includes(event.key)) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        try {
          const project = findLocalViewerProject(projectId);
          if (project) setResult((current) => {
            const next = { ...project, storageMode: "LOCAL" };
            return JSON.stringify(current.project) === JSON.stringify(next) ? current : { ...current, project: next };
          });
        } catch { /* Preserve the displayed world if another tab is still saving. */ }
      }, 350);
    }
    window.addEventListener("storage", refresh);
    window.addEventListener("digital-twin-roi-change", refresh);
    return () => { clearTimeout(timer); window.removeEventListener("storage", refresh); window.removeEventListener("digital-twin-roi-change", refresh); };
  }, [projectId, localImport]);
  useEffect(() => {
    if (!result.project?.sessionOnly) return;
    function refreshServerProject() {
      const latest = findLocalViewerProject(projectId);
      if (!latest?.sessionOnly) return;
      const next = localViewerProject(latest);
      setResult((current) => !current.project || JSON.stringify(current.project) === JSON.stringify(next)
        ? current : { ...current, project: next });
    }
    window.addEventListener("project-session-changed", refreshServerProject);
    return () => window.removeEventListener("project-session-changed", refreshServerProject);
  }, [projectId, result.project?.sessionOnly]);
  if (result.loading) {
    const sidebar = result.scope && result.scope !== "SINGLE_EQUIPMENT" && !requestedEquipmentId;
    return <div className={`${paletteStyles.palette} ${portalStyles.page}`} data-theme={theme}>
      <div className={viewerStyles.layout} data-sidebar={Boolean(sidebar)}>
        <div className={viewerStyles.loadingTools} inert aria-hidden="true">
          <WorldMenu sidebarOpen={Boolean(sidebar)} />
          <div className={viewerStyles.sceneTools}>
            <div>
              <button type="button" disabled>초음파</button>
              <button type="button" disabled>열화상</button>
              <button type="button" disabled>알림</button>
            </div>
          </div>
          <div className={viewerStyles.controlDock}>
            <div data-viewer-control="layers">
              <button type="button" disabled>설비 화면 구성<ChevronDownIcon size={16} /></button>
            </div>
            <div data-viewer-control="doors">
              <div>
                <button type="button" disabled>문 열림</button>
                <button type="button" disabled aria-expanded="false" aria-label="문별 조작"><ChevronDownIcon size={16} /></button>
              </div>
            </div>
            <div className={viewerStyles.zoom}>
              <button type="button" disabled aria-label="확대">+</button>
              <output>100%</output>
              <button type="button" disabled aria-label="축소">−</button>
            </div>
          </div>
        </div>
        {sidebar && <aside className={`${portalStyles.sidebar} ${viewerStyles.loadingSidebar}`} aria-hidden="true">
          <div className={portalStyles.workspace}><strong>{result.name}</strong></div>
          <div /><i /><i /><i />
        </aside>}
        <ViewerLoadingScreen projectLoading loading={loading} projectName={result.name} />
      </div>
    </div>;
  }
  if (result.error) return <ProjectOpenFailure error={result.error} onRetry={() => {
    setResult({ loading: true });
    setLoading(createViewerLoadingProgress());
  }} />;
  const { World, project } = result;
  return <World project={project} requestedEquipmentId={requestedEquipmentId} operationsSection={operationsSection} operationsRecord={operationsRecord} />;
}
