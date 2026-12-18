import { useEffect, useState } from "react";

import CustomBuildingEditorPage from "@/features/customAssets/building/CustomBuildingEditorPage";
import "@/features/customAssets/building/registerBuildingAssetType";
import CustomEquipmentEditorPage from "@/features/customAssets/equipment/CustomEquipmentEditorPage";
import "@/features/customAssets/equipment/registerEquipmentAssetType";
import { CustomAssetProvider } from "@/features/customAssets/components/CustomAssetProvider";
import { useCustomAssets } from "@/features/customAssets/components/customAssetContext";
import CustomWorkshopPage from "@/features/customAssets/components/CustomWorkshopPage";
import DigitalTwinEditorPage from "@/features/digitalTwin/editor/DigitalTwinEditorPage";
import LandingPage from "@/features/portal/landing/LandingPage";
import ProjectsPage from "@/features/portal/projects/ProjectsPage";
import { findLocalViewerProject } from "@/features/portal/projects/projectViewerLoader";
import { createProject, openProject, openRemoteProject } from "@/features/portal/projects/projectRepository";
import { activeSessionProject, isTemporaryProject } from "@/features/portal/projects/projectSession.js";
import { projectApiBase } from "@/features/portal/projects/projectConfigurationApi";
import { loadEditableProject } from "@/features/portal/projects/projectEditApi";
import ProjectOpenFailure from "@/features/portal/projects/ProjectOpenFailure";
import ProjectSaveFailureDialog from "@/features/portal/projects/ProjectSaveFailureDialog";
import ProjectSaveProgressDialog from "@/features/portal/projects/ProjectSaveProgressDialog";
import { allowHistoryNavigation } from "./navigationGuard.js";
import ProjectViewerPage from "@/features/portal/projects/ProjectViewerPage";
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
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({ ready: false, error: "" });
  useEffect(() => {
    const controller = new AbortController();
    async function open() {
      if (!projectId) {
        if (!activeSessionProject()) createProject();
        setState({ ready: true, error: "" });
        return;
      }
      const local = findLocalViewerProject(projectId);
      if (local && (isTemporaryProject(local) || !projectApiBase || local.storageMode !== "SERVER")) {
        openProject(local.id);
      } else {
        const serverId = local?.serverProjectId || projectId;
        const saved = await loadEditableProject(serverId, controller.signal);
        controller.signal.throwIfAborted();
        openRemoteProject(local?.id || projectId, saved.layout, saved.revision, window.localStorage, serverId, saved.sessionAssets);
      }
      setState({ ready: true, error: "" });
    }
    open().catch((error) => {
      if (!controller.signal.aborted) setState({ ready: false, error });
    });
    return () => controller.abort();
  }, [projectId, attempt]);
  if (state.error) return <ProjectOpenFailure error={state.error} onRetry={() => {
    setState({ ready: false, error: "" });
    setAttempt((value) => value + 1);
  }} />;
  return state.ready ? <DigitalTwinEditorPage customAssetRevision={revision} /> : <p role="status">편집 화면을 여는 중…</p>;
}

function AppRoute() {
  const location = usePathname();
  const [pathname, search = ""] = location.url.split("?");
  const { revision } = useCustomAssets();
  if (pathname === "/") return <LandingPage />;
  if (pathname === "/projects" || pathname === "/projects/") return <ProjectsPage />;
  const operationsSection = getOperationsSection(pathname);
  if (pathname === "/viewer" || pathname === "/viewer/" || operationsSection) {
    const projectId = new URLSearchParams(search).get("project");
    const equipmentId = new URLSearchParams(search).get("equipment");
    return projectId
      ? <ProjectViewerPage key={`${projectId}:${equipmentId ?? ""}`} projectId={projectId} requestedEquipmentId={equipmentId} operationsSection={operationsSection} operationsRecord={location.record} />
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
  return <CustomAssetProvider><AppRoute /><ProjectSaveFailureDialog /><ProjectSaveProgressDialog /></CustomAssetProvider>;
}

export default App;
