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
  if (!sessions.has(base)) sessions.set(base, { projects: new Map(), values: new Map(), activeId: null });
  return sessions.get(base);
}
export function isTemporaryProject(project) {
  return Boolean(project?.sessionOnly && (!project.savedRevision || project.pendingSave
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
  state.projects.set(project.id, { ...project, sessionOnly: true, storageMode: "LOCAL" });
  state.values.set(`${ROI_PREFIX}${project.id}`, JSON.stringify(project.layout.importedRois ?? []));
  for (const kind of Object.keys(files)) for (const asset of assets[kind]) files[kind].set(asset.id, { owner: project.id, asset });
  liveSessions.add(state);
  watchUnload();
  announce();
}
export function removeSessionProject(id, storage = window.localStorage) {
  const state = session(storage);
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
export function listSessionAssets(kind) { return [...files[kind].values()].map((value) => value.asset); }
export function putSessionAsset(kind, asset) {
  const owner = files[kind].get(asset.id)?.owner ?? assetOwner;
  if (!owner) return false;
  files[kind].set(asset.id, { owner, asset });
  return true;
}
export function removeSessionAsset(kind, id) { return files[kind].delete(id); }

// Only the active editor document and imported-project ROI keys are redirected.
// Existing persistent projects, user preferences and unrelated storage stay intact.
export function getSessionStorage(storage = window.localStorage) {
  if (bases.has(storage)) return storage;
  const state = session(storage);
  if (state.storage) return state.storage;
  const ownsRoi = (key) => [...state.projects.keys()].some((id) => key === `${ROI_PREFIX}${id}` || key.startsWith(`${ROI_PREFIX}${id}:`));
  const adapter = {
    getItem(key) {
      if (key === LAYOUT_KEY && state.activeId) return JSON.stringify(state.projects.get(state.activeId).layout);
      if (ownsRoi(key)) return state.values.get(key) ?? null;
      return storage.getItem(key);
    },
    setItem(key, value) {
      if (key === LAYOUT_KEY && state.activeId) { updateSessionProject(state.activeId, { layout: JSON.parse(value) }, storage); return; }
      if (ownsRoi(key)) { state.values.set(key, String(value)); return; }
      storage.setItem(key, value);
    },
    removeItem(key) {
      if (ownsRoi(key)) { state.values.delete(key); return; }
      storage.removeItem(key);
    },
  };
  bases.set(adapter, storage);
  state.storage = adapter;
  return adapter;
}
