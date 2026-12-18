import { useMemo, useState, useSyncExternalStore } from "react";
import { activeSessionProject, captureSessionFiles, getSessionStorage, isTemporaryProject, sessionAsset } from "../../../portal/projects/projectSession.js";
import { roiStorageKey } from "../../../portal/projects/projectRepository.js";

// Most editor branches retain their references. Visit only changed branches,
// without serializing images or the entire layout on every pointer movement.
function sameValue(a, b) {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  if (a instanceof Blob || b instanceof Blob) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((item, i) => sameValue(item, b[i]));
  const keys = Object.keys(a).filter((key) => a[key] !== undefined);
  return keys.length === Object.keys(b).filter((key) => b[key] !== undefined).length
    && keys.every((key) => sameValue(a[key], b[key]));
}

function editableLayout(layout) {
  const hierarchy = { ...layout.hierarchy };
  delete hierarchy.selectedNodeId;
  delete hierarchy.activeRoomId;
  return { ...layout, name: layout.name?.trim(), savedAt: null, hierarchy };
}

export function hasProjectEdits(initial, current) {
  return !sameValue(editableLayout(initial), editableLayout(current));
}

function subscribe(listener) {
  const events = ["digital-twin-roi-change", "project-session-asset-change", "project-session-changed"];
  for (const event of events) window.addEventListener(event, listener);
  return () => { for (const event of events) window.removeEventListener(event, listener); };
}

export default function useProjectSaveVisibility(layout, ready) {
  const [server] = useState(() => {
    const project = activeSessionProject();
    if (project?.storageMode !== "SERVER" || !project.savedRevision || isTemporaryProject(project)) return null;
    const key = roiStorageKey(project.id);
    return { key, rois: getSessionStorage().getItem(key), files: captureSessionFiles(project.id) };
  });
  // Compare with the hydrated editor, including defaults filled in for older revisions.
  const [initial, setInitial] = useState(null);
  if (server && ready && !initial) setInitial(layout);
  const changed = useMemo(() => initial && hasProjectEdits(initial, layout), [initial, layout]);
  const otherChanges = useSyncExternalStore(subscribe, () => Boolean(server && (
    activeSessionProject()?.pendingSave || getSessionStorage().getItem(server.key) !== server.rois
    || Object.entries(server.files).some(([kind, records]) =>
      records.some(([id, { asset }]) => sessionAsset(kind, id) !== asset))
  )), () => false);
  return !server || Boolean(changed || otherChanges);
}
