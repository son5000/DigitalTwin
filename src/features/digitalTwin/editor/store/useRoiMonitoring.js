import { useMemo, useSyncExternalStore } from "react";
import { createRoiRepository, roiStorageKey } from "../api/roiRepository.js";
import { LAYOUT_STORAGE_KEY } from "../model/layoutInitialization.js";
import { PROJECT_STORAGE_KEY } from "../../../portal/projects/projectRepository.js";

const stores = new Map();
function createStore(projectId, live) {
  const repository = createRoiRepository(projectId, window.localStorage, { persistServerProject: live });
  let state = { rois: [], readings: [], loading: true, error: "", now: Date.now(), shared: repository.shared };
  let roisSignature = JSON.stringify(state.rois);
  let lastRoiRefresh = 0;
  let timer, controller, generation = 0, refreshing = false;
  const listeners = new Set();
  const emit = (patch) => { state = { ...state, ...patch }; listeners.forEach((listener) => listener()); };
  async function fetchLatest(readingsOnly) {
    refreshing = true;
    const version = ++generation;
    controller?.abort();
    controller = new AbortController();
    const requestController = controller;
    const timeout = setTimeout(() => requestController.abort(), 10000);
    try {
      const [rois, readings] = await Promise.all([
        readingsOnly ? Promise.resolve(state.rois) : repository.list(controller.signal),
        live ? repository.readings(controller.signal) : Promise.resolve([]),
      ]);
      if (version === generation) {
        const nextSignature = readingsOnly ? roisSignature : JSON.stringify(rois);
        const stableRois = readingsOnly || nextSignature === roisSignature ? state.rois : rois;
        if (!readingsOnly) roisSignature = nextSignature;
        if (!readingsOnly) lastRoiRefresh = Date.now();
        emit({ rois: stableRois, readings, shared: repository.shared, error: "", loading: false, now: Date.now() });
      }
    } catch (error) {
      if (version === generation) emit({ error: error.name === "AbortError" ? "서버 응답이 지연되고 있습니다. 다시 연결합니다." : error.message, readings: [], loading: false, now: Date.now() });
    } finally { clearTimeout(timeout); if (version === generation) refreshing = false; }
  }
  const refresh = () => fetchLatest(false);
  const refreshReadings = () => fetchLatest(true);
  const sync = (event) => { if (event.key === null || [roiStorageKey(projectId), LAYOUT_STORAGE_KEY, PROJECT_STORAGE_KEY].includes(event.key)
    || event.type === "digital-twin-layout-saved" || event.detail?.projectId === projectId) void refresh(); };
  return {
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1) {
        void refresh();
        window.addEventListener("storage", sync);
        window.addEventListener("digital-twin-layout-saved", sync);
        window.addEventListener("digital-twin-roi-change", sync);
        timer = setInterval(() => {
          if (live && repository.shared && !refreshing) void (Date.now() - lastRoiRefresh >= 30000 ? refresh() : refreshReadings());
          else emit({ now: Date.now() });
        }, 3000);
      }
      return () => {
        listeners.delete(listener);
        if (!listeners.size) { clearInterval(timer); generation++; controller?.abort(); window.removeEventListener("storage", sync); window.removeEventListener("digital-twin-layout-saved", sync); window.removeEventListener("digital-twin-roi-change", sync); }
      };
    },
    refresh,
    async save(roi, equipment) { const saved = await repository.save(roi, equipment); await refresh(); return saved; },
    async remove(roi) { await repository.remove(roi); await refresh(); },
    preview: repository.preview,
  };
}

const deferSubscription = () => () => {};

export default function useRoiMonitoring(projectId, { live = true, deferRemote = false } = {}) {
  const store = useMemo(() => {
    const key = JSON.stringify([projectId, live]);
    if (!stores.has(key)) stores.set(key, createStore(projectId, live));
    return stores.get(key);
  }, [projectId, live]);
  // Local ROI geometry can be rendered immediately without a remote subscription.
  const subscribe = deferRemote && store.snapshot().shared ? deferSubscription : store.subscribe;
  const state = useSyncExternalStore(subscribe, store.snapshot);
  return { ...state, save: store.save, remove: store.remove, refresh: store.refresh, preview: store.preview };
}
