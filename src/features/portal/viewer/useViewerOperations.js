import { useEffect, useMemo, useSyncExternalStore } from "react";
import { createOperationsStore } from "./operationsStore.js";

export default function useViewerOperations(projectId, notifications, serverProjectId = null) {
  const store = useMemo(() => createOperationsStore({ projectId, serverProjectId, storage: window.localStorage, events: window }), [projectId, serverProjectId]);
  const state = useSyncExternalStore(store.subscribe, store.snapshot);
  useEffect(() => store.start(), [store]);
  useEffect(() => { store.ingest(notifications); }, [store, notifications, state.ready]);
  return { ...state, change: store.change, reload: store.reload };
}
