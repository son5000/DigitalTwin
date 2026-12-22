import { cacheRemoteProject, readProjects } from "./projectRepository.js";
import { projectApiBase } from "./projectConfigurationApi.js";
import { loadViewerProjectConfiguration } from "./projectViewerApi.js";
import { loadViewerProjectAssets } from "./projectAssetApi.js";
import { bindSessionArchive, getSessionProject, isTemporaryProject, removeSessionProject } from "./projectSession.js";
import { removeAbandonedViewerFiles } from "./viewerArchiveFile.js";

export function localViewerProject(project) {
  return { ...project, revision: project.savedRevision ?? project.revision,
    storageMode: project.sessionOnly && !isTemporaryProject(project) ? "SERVER" : "LOCAL" };
}

export function findLocalViewerProject(projectId, storage = window.localStorage) {
  return readProjects(storage).projects.find((item) => item.id === projectId || item.serverProjectId === projectId);
}

function hasUnsavedChanges(project) {
  return project && (project.pendingSave || project.layout.savedAt !== project.serverSavedAt);
}

export async function loadProjectForViewer(projectId, signal, storage = window.localStorage, loading) {
  const local = findLocalViewerProject(projectId, storage);
  if (!projectApiBase || (local && local.storageMode !== "SERVER")) {
    if (!local) throw new Error("프로젝트를 찾을 수 없습니다. 임시 프로젝트였다면 압축파일을 다시 가져와 주세요.");
    return localViewerProject(local);
  }
  const serverId = local?.serverProjectId ?? projectId;
  // Run in parallel with the API call, even if this revision has no large ZIP.
  void removeAbandonedViewerFiles().catch(() => {});
  let result;
  try {
    result = await loadViewerProjectConfiguration(serverId, signal);
  } catch (error) {
    signal?.throwIfAborted();
    // Only a previously saved, unchanged copy is eligible for offline viewing.
    if (local?.savedRevision && !hasUnsavedChanges(local) && error.requestInfo?.failureType === "NETWORK") {
      return { ...local, storageMode: "LOCAL", localFallback: true };
    }
    throw error;
  }
  // After receiving a revision, never substitute another version if its assets fail.
  signal?.throwIfAborted();
  loading?.configuration(result.layout);
  let release;
  try {
    const sessionAssets = await loadViewerProjectAssets(serverId, result.revision, result.layout, signal, result.assetManifest, {
      sessionOnly: !hasUnsavedChanges(local), onProgress: loading?.assets,
      onViewerFile: signal && ((dispose) => { release = dispose; }),
    });
    signal?.throwIfAborted();
    const project = { id: local?.id ?? serverId, serverProjectId: serverId, externalProjectId: result.externalProjectId,
      layout: result.layout, revision: result.revision, savedRevision: result.revision,
      serverSavedAt: result.layout.savedAt, storageMode: "SERVER" };
    const latest = findLocalViewerProject(projectId, storage);
    if (!hasUnsavedChanges(latest)) cacheRemoteProject(project, storage, sessionAssets);
    else if (sessionAssets) throw new Error("불러오는 동안 프로젝트가 변경되었습니다. 목록에서 다시 열어 주세요.");
    if (release) {
      const opened = getSessionProject(project.id, storage);
      bindSessionArchive(sessionAssets, signal, release, () => {
        if (getSessionProject(project.id, storage) === opened) removeSessionProject(project.id, storage);
      });
    }
    return project;
  } catch (error) {
    release?.();
    throw error;
  }
}
