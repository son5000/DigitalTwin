import { useEffect, useMemo, useSyncExternalStore } from "react";
import { createOperationsStore } from "./operationsStore.js";

export default function useViewerOperations(projectId, notifications, serverProjectId = null, enabled = true) {
  const store = useMemo(() => createOperationsStore({ projectId, serverProjectId, storage: window.localStorage, events: window }), [projectId, serverProjectId]);
  const state = useSyncExternalStore(store.subscribe, store.snapshot);
  useEffect(() => enabled ? store.start() : undefined, [store, enabled]);
  useEffect(() => { if (enabled) store.ingest(notifications); }, [store, enabled, notifications, state.ready]);
  return { ...state, change: store.change, reload: store.reload };
}
