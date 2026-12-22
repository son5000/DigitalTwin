import { LAYOUT_STORAGE_KEY } from "../../digitalTwin/editor/model/layoutInitialization.js";
import { PROJECT_STORAGE_KEY, readProjects, roiStorageKey } from "./projectRepository.js";
import { activeSessionProject, captureSessionFiles, getSessionStorage, restoreSessionFiles } from "./projectSession.js";

export function captureEditorSnapshot(base = window.localStorage) {
  const project = activeSessionProject(base);
  const storage = getSessionStorage(base), id = project?.id ?? readProjects(base).activeId;
  const keys = [LAYOUT_STORAGE_KEY, roiStorageKey(id), `${roiStorageKey(id)}:local`];
  return { id, revision: project?.savedRevision, files: project && captureSessionFiles(id),
    values: keys.map((key) => [key, storage.getItem(key)]) };
}

export function restoreEditorSnapshot(snapshot, base = window.localStorage) {
  if (!snapshot || readProjects(base).activeId !== snapshot.id) throw new Error("프로젝트 상태를 확인한 후 다시 시도해 주세요.");
  const storage = getSessionStorage(base);
  for (const [key, value] of snapshot.values) {
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, value);
  }
  if (snapshot.files) {
    restoreSessionFiles(snapshot.id, snapshot.files);
    return;
  }
  const raw = base.getItem(PROJECT_STORAGE_KEY);
  if (raw) {
    const registry = JSON.parse(raw), layout = snapshot.values[0][1];
    if (!registry.projects.some((project) => project.id === snapshot.id)) return;
    registry.projects = registry.projects.flatMap((project) => project.id !== snapshot.id ? [project]
      : layout ? [{ ...project, layout: JSON.parse(layout) }] : []);
    base.setItem(PROJECT_STORAGE_KEY, JSON.stringify(registry));
  }
}
