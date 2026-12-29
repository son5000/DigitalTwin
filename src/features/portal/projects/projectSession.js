// Imported projects and their files live only in this page session. They never
// consume localStorage/IndexedDB quota before the user explicitly saves remotely.
const sessions = new WeakMap();
const bases = new WeakMap();
const liveSessions = new Set();
const files = { equipment: new Map(), textures: new Map(), custom: new Map() };
const LAYOUT_KEY = "digital-twin-editor-layout";
const ROI_PREFIX = "digital-twin-rois-v1:";
let assetOwner = null;
let listeningWindow = null;

export const projectStorageBase = (storage) => bases.get(storage) ?? storage;
function session(storage) {
  const base = projectStorageBase(storage);
  if (!sessions.has(base)) sessions.set(base, { projects: new Map(), values: new Map(), uploads: new Map(), serverBundles: new Map(), activeId: null });
  return sessions.get(base);
}
export function isTemporaryProject(project) {
  return Boolean(project?.sessionOnly && project.layout && (!project.savedRevision || project.pendingSave
    || project.layout.savedAt !== project.serverSavedAt));
}
export function hasTemporaryProjects() {
  return [...liveSessions].some((state) => [...state.projects.values()].some(isTemporaryProject));
}
function watchUnload() {
  if (typeof window === "undefined" || listeningWindow === window) return;
  window.addEventListener?.("beforeunload", (event) => {
    if (!hasTemporaryProjects()) return;
    event.preventDefault(); event.returnValue = "";
  });
  listeningWindow = window;
}
function announce() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("project-session-changed"));
}
export function getSessionProject(id, storage = window.localStorage) { return session(storage).projects.get(id); }
export function listSessionProjects(storage = window.localStorage) { return [...session(storage).projects.values()]; }

// Keep the original Blob out of JSON checkpoints, diagnostics and viewer snapshots.
export function getPendingUpload(id, storage) { return session(storage).uploads.get(id); }
export function getServerBundle(id, storage) { return session(storage).serverBundles.get(id); }
export function setServerBundle(id, bundle, storage) {
  const state = session(storage), project = state.projects.get(id);
  if (project && bundle?.projectId === project.serverProjectId && bundle.revision === project.savedRevision) {
    state.serverBundles.set(id, bundle);
  }
}
export function setPendingUpload(id, upload, storage) {
  const { uploads } = session(storage);
  if (upload) uploads.set(id, upload);
  else uploads.delete(id);
}

// A new viewer tab receives only this project's in-memory files and ROI values.
export function serveViewerSession(channelId, storage = window.localStorage) {
  const channel = new BroadcastChannel(channelId);
  channel.onmessage = ({ data }) => {
    if (data?.type !== "request") return;
    const state = session(storage);
    const project = state.projects.get(data.projectId);
    if (!project) return;
    const assets = {};
    for (const [kind, records] of Object.entries(files)) {
      assets[kind] = [...records.values()].filter(({ owner }) => owner === project.id).map(({ asset }) => asset);
    }
    const prefix = ROI_PREFIX + project.id;
    const values = [...state.values].filter(([key]) => key === prefix || key.startsWith(prefix + ":"));
    channel.postMessage({ type: "snapshot", requestId: data.requestId, project, assets, values });
  };
  return () => channel.close();
}

export async function receiveViewerSession(channelId, projectId, signal, storage = window.localStorage) {
  signal.throwIfAborted();
  const channel = new BroadcastChannel(channelId);
  const requestId = crypto.randomUUID();
  const timeout = AbortSignal.timeout(15000);
  const stop = AbortSignal.any([signal, timeout]);
  try {
    const snapshot = await new Promise((resolve, reject) => {
      stop.addEventListener("abort", () => reject(new Error("임시 프로젝트를 열지 못했습니다. 원래 목록 탭에서 다시 열어 주세요.")), { once: true });
      channel.onmessage = ({ data }) => {
        if (data?.type === "snapshot" && data.requestId === requestId && data.project?.id === projectId) resolve(data);
      };
      channel.postMessage({ type: "request", projectId, requestId });
    });
    signal.throwIfAborted();
    registerSessionProject(snapshot.project, snapshot.assets, storage);
    const state = session(storage);
    for (const [key, value] of snapshot.values) state.values.set(key, value);
    return snapshot;
  } finally {
    channel.close();
  }
}
export function activeSessionProject(storage = window.localStorage) {
  const state = session(storage);
  return state.projects.get(state.activeId) ?? null;
}
export function activateSessionProject(id, storage = window.localStorage) {
  const state = session(storage);
  state.activeId = state.projects.has(id) ? id : null;
  assetOwner = state.activeId;
}
export function setSessionAssetOwner(id) { assetOwner = id; }
export function updateSessionProject(id, changes, storage = window.localStorage) {
  const state = session(storage), current = state.projects.get(id);
  if (!current) return false;
  state.projects.set(id, { ...current, ...changes, sessionOnly: true });
  announce();
  return true;
}
export function registerSessionProject(project, assets, storage = window.localStorage) {
  const state = session(storage);
  // A reopened project can only reuse its own verified download.
  state.serverBundles.delete(project.id);
  // New projects send their original local UUID on creation. Server IDs are not mapping keys.
  const externalProjectId = project.externalProjectId ?? (project.serverProjectId || project.storageMode === "SERVER" ? null : project.id);
  state.projects.set(project.id, { ...project, externalProjectId, sessionOnly: true, storageMode: project.storageMode ?? "LOCAL" });
  if (assets.serverBundle) setServerBundle(project.id, assets.serverBundle, storage);
  state.values.set(`${ROI_PREFIX}${project.id}`, JSON.stringify(project.layout?.importedRois ?? []));
  state.values.delete(`${ROI_PREFIX}${project.id}:local`);
  for (const kind of Object.keys(files)) for (const asset of assets[kind] ?? []) files[kind].set(asset.id, { owner: project.id, asset });
  liveSessions.add(state);
  watchUnload();
  announce();
}
export function removeSessionProject(id, storage = window.localStorage) {
  const state = session(storage);
  state.uploads.delete(id);
  state.serverBundles.delete(id);
  if (!state.projects.delete(id)) return false;
  for (const key of state.values.keys()) if (key === `${ROI_PREFIX}${id}` || key.startsWith(`${ROI_PREFIX}${id}:`)) state.values.delete(key);
  for (const records of Object.values(files)) for (const [key, value] of records) if (value.owner === id) records.delete(key);
  if (state.activeId === id) activateSessionProject(null, storage);
  if (!state.projects.size) liveSessions.delete(state);
  announce();
  if (typeof window !== "undefined") window.dispatchEvent(new Event("custom-assets:changed"));
  return true;
}
export function sessionAsset(kind, id) { return files[kind].get(id)?.asset; }

// The editor can keep unsaved work after leaving the route. Keep the archive
// until no open session uses its model or texture slices.
export function bindSessionArchive(assets, signal, release, onClose) {
  function clean(event) {
    if (event?.persisted) return;
    if (event?.type !== "pagehide" && ["equipment", "textures"].some((kind) =>
      assets[kind].some((asset) => sessionAsset(kind, asset.id) === asset))) return;
    globalThis.window?.removeEventListener("project-session-changed", clean);
    globalThis.window?.removeEventListener("pagehide", clean);
    release();
  }
  function close() {
    onClose?.();
    globalThis.window?.addEventListener("project-session-changed", clean);
    globalThis.window?.addEventListener("pagehide", clean);
    clean();
  }
  if (signal.aborted) close();
  else signal.addEventListener("abort", close, { once: true });
}

export function captureSessionFiles(owner) {
  return Object.fromEntries(Object.entries(files).map(([kind, records]) =>
    [kind, [...records.entries()].filter(([, record]) => record.owner === owner)]));
}
export function restoreSessionFiles(owner, snapshot) {
  for (const [kind, records] of Object.entries(files)) {
    for (const [key, record] of records) if (record.owner === owner) records.delete(key);
    for (const [key, record] of snapshot[kind]) records.set(key, record);
  }
}
export function listSessionAssets(kind) { return [...files[kind].values()].map((value) => value.asset); }
export function putSessionAsset(kind, asset) {
  const owner = files[kind].get(asset.id)?.owner ?? assetOwner;
  if (!owner) return false;
  files[kind].set(asset.id, { owner, asset });
  if (typeof window !== "undefined") window.dispatchEvent(new Event("project-session-asset-change"));
  return true;
}
export function removeSessionAsset(kind, id) {
  const removed = files[kind].delete(id);
  if (removed && typeof window !== "undefined") window.dispatchEvent(new Event("project-session-asset-change"));
  return removed;
}

// Only the active editor document and imported-project ROI keys are redirected.
// Existing persistent projects, user preferences and unrelated storage stay intact.
export function getSessionStorage(storage = window.localStorage) {
  if (bases.has(storage)) return storage;
  const state = session(storage);
  if (state.storage) return state.storage;
  const ownsRoi = (key) => [...state.projects.keys()].some((id) => key === `${ROI_PREFIX}${id}` || key.startsWith(`${ROI_PREFIX}${id}:`));
  const adapter = {
    getItem(key) {
      if (key === LAYOUT_KEY && state.activeId) {
        const layout = state.projects.get(state.activeId).layout;
        return layout ? JSON.stringify(layout) : null;
      }
      if (ownsRoi(key)) return state.values.get(key) ?? null;
      return storage.getItem(key);
    },
    setItem(key, value) {
      if (key === LAYOUT_KEY && state.activeId) { updateSessionProject(state.activeId, { layout: JSON.parse(value) }, storage); return; }
      if (ownsRoi(key)) { state.values.set(key, String(value)); return; }
      storage.setItem(key, value);
    },
    removeItem(key) {
      if (key === LAYOUT_KEY && state.activeId) { updateSessionProject(state.activeId, { layout: null }, storage); return; }
      if (ownsRoi(key)) { state.values.delete(key); return; }
      storage.removeItem(key);
    },
  };
  bases.set(adapter, storage);
  state.storage = adapter;
  return adapter;
}
