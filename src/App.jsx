import { useEffect, useState } from "react";

import CustomBuildingEditorPage from "@/features/customAssets/building/CustomBuildingEditorPage";
import "@/features/customAssets/building/registerBuildingAssetType";
import CustomEquipmentEditorPage from "@/features/customAssets/equipment/CustomEquipmentEditorPage";
import "@/features/customAssets/equipment/registerEquipmentAssetType";
import { CustomAssetProvider } from "@/features/customAssets/components/CustomAssetProvider";
import { useCustomAssets } from "@/features/customAssets/components/customAssetContext";
import CustomWorkshopPage from "@/features/customAssets/components/CustomWorkshopPage";
import EditorLoadingLayout from "@/features/digitalTwin/editor/components/EditorLoadingLayout";
import useEditorTheme from "@/features/digitalTwin/editor/store/useEditorTheme";
import { getProjectName } from "@/features/digitalTwin/editor/model/projectMetadata";
import LandingPage from "@/features/portal/landing/LandingPage";
import ProjectsPage from "@/features/portal/projects/ProjectsPage";
import DesktopAlarmPopup from "@/features/portal/projects/DesktopAlarmPopup";
import { findLocalViewerProject } from "@/features/portal/projects/projectViewerLoader";
import { createProject, openProject, openRemoteProject } from "@/features/portal/projects/projectRepository";
import { activeSessionProject, isTemporaryProject } from "@/features/portal/projects/projectSession.js";
import { projectApiBase } from "@/features/portal/projects/projectConfigurationApi";
import { loadEditableProject } from "@/features/portal/projects/projectEditApi";
import ProjectOpenFailure from "@/features/portal/projects/ProjectOpenFailure";
import ProjectSaveFailureDialog from "@/features/portal/projects/ProjectSaveFailureDialog";
import ProjectSaveProgressDialog from "@/features/portal/projects/ProjectSaveProgressDialog";
import { allowHistoryNavigation } from "./navigationGuard.js";
import ProjectViewerEntry from "@/features/portal/projects/ProjectViewerEntry";
import { getOperationsSection } from "@/features/portal/viewer/operationsNavigation";

function usePathname() {
  const readLocation = () => ({ url: window.location.pathname + window.location.search, record: window.history.state?.operationsRecord ?? null });
  const [pathname, setPathname] = useState(readLocation);
  useEffect(() => {
    const handleNavigation = () => { if (allowHistoryNavigation()) setPathname(readLocation()); };
    window.addEventListener("popstate", handleNavigation);
    return () => window.removeEventListener("popstate", handleNavigation);
  }, []);
  return pathname;
}

function ProjectEditorEntry({ projectId, revision }) {
  const { theme, toggleTheme } = useEditorTheme();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({});
  useEffect(() => {
    const controller = new AbortController();
    async function open() {
      if (!projectId) {
        if (!activeSessionProject()) createProject();
        return;
      }
      const local = findLocalViewerProject(projectId);
      if (local && (isTemporaryProject(local) || !projectApiBase || local.storageMode !== "SERVER")) {
        openProject(local.id);
      } else {
        const serverId = local?.serverProjectId || projectId;
        const saved = await loadEditableProject(serverId, controller.signal, ({ layout, assetManifest }) => {
          if (!controller.signal.aborted) setState({
            projectName: getProjectName(layout),
            message: assetManifest.length ? "모델과 이미지를 불러오는 중입니다." : "편집 화면을 준비하는 중입니다.",
          });
        });
        controller.signal.throwIfAborted();
        openRemoteProject(local?.id || projectId, saved.layout, saved.revision, window.localStorage, serverId, saved.sessionAssets, saved.externalProjectId);
      }
    }
    // Load editor code alongside the project, but only mount it with verified assets.
    Promise.all([import("@/features/digitalTwin/editor/DigitalTwinEditorPage"), open()]).then(([module]) => {
      if (!controller.signal.aborted) setState((current) => ({ ...current, Editor: module.default }));
    }).catch((error) => {
      if (controller.signal.aborted) return;
      controller.abort();
      setState({ error });
    });
    return () => controller.abort();
  }, [projectId, attempt]);
  if (state.error) return <ProjectOpenFailure error={state.error} onRetry={() => {
    setState({});
    setAttempt((value) => value + 1);
  }} />;
  const { Editor, projectName, message } = state;
  return Editor ? <Editor customAssetRevision={revision} initialProjectName={projectName} theme={theme} toggleTheme={toggleTheme} />
    : <EditorLoadingLayout projectName={projectName} message={message} />;
}

function AppRoute({ location }) {
  const [pathname, search = ""] = location.url.split("?");
  const { revision } = useCustomAssets();
  if (pathname === "/") return <LandingPage />;
  if (pathname === "/projects" || pathname === "/projects/") return <ProjectsPage />;
  const operationsSection = getOperationsSection(pathname);
  if (pathname === "/viewer" || pathname === "/viewer/" || operationsSection) {
    const projectId = new URLSearchParams(search).get("project");
    const equipmentId = new URLSearchParams(search).get("equipment");
    return projectId
      ? <ProjectViewerEntry key={`${projectId}:${equipmentId ?? ""}:${new URLSearchParams(search).get("session") ?? ""}`} projectId={projectId} requestedEquipmentId={equipmentId} operationsSection={operationsSection} operationsRecord={location.record} />
      : <ProjectsPage />;
  }
  if (pathname === "/custom" || pathname === "/custom/" || pathname === "/custom/buildings" || pathname === "/custom/buildings/" || pathname === "/custom/equipment" || pathname === "/custom/equipment/") return <CustomWorkshopPage />;
  if (pathname === "/custom/buildings/new") return <CustomBuildingEditorPage />;
  const editMatch = pathname.match(/^\/custom\/buildings\/([^/]+)\/edit\/?$/);
  if (editMatch) return <CustomBuildingEditorPage assetId={decodeURIComponent(editMatch[1])} />;
  if (pathname === "/custom/equipment/new") return <CustomEquipmentEditorPage />;
  const equipmentEditMatch = pathname.match(/^\/custom\/equipment\/([^/]+)\/edit\/?$/);
  if (equipmentEditMatch) return <CustomEquipmentEditorPage assetId={decodeURIComponent(equipmentEditMatch[1])} />;
  if (pathname === "/editor" || pathname === "/editor/") {
    const projectId = new URLSearchParams(search).get("project");
    return <ProjectEditorEntry key={projectId} projectId={projectId} revision={revision} />;
  }
  return <ProjectEditorEntry revision={revision} />;
}

function App() {
  const location = usePathname();
  return <CustomAssetProvider>
    <AppRoute location={location} />
    <ProjectSaveFailureDialog /><ProjectSaveProgressDialog />
    {window.checkDDesktop?.onAlarms && <DesktopAlarmPopup url={location.url} />}
  </CustomAssetProvider>;
}

export default App;
