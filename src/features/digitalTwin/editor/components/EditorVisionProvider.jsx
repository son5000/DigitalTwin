import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { activeSessionProject } from "../../../portal/projects/projectSession.js";
import { loadEditorSensorSnapshot } from "../api/editorSensorSnapshot.js";
import { createEditorSnapshots } from "../model/editorVisionSnapshots.js";
import useSensorProjectionFrames from "../store/useSensorProjectionFrames";
import { EditorVisionFrames, editorSensorSources } from "../store/editorVisionFrames.js";

export default function EditorVisionProvider({ sensors, equipmentId, children }) {
  const [cache] = useState(() => createEditorSnapshots(loadEditorSensorSnapshot));
  const snapshots = useSyncExternalStore(cache.subscribe, cache.getSnapshot);
  const project = activeSessionProject();
  const projectId = project?.externalProjectId || project?.serverProjectId;
  const serverProjectId = project?.serverProjectId;
  const sources = useMemo(() => editorSensorSources(sensors, projectId, serverProjectId), [sensors, projectId, serverProjectId]);
  const selected = useMemo(() => sources.filter((s) => equipmentId && s.equipmentId === equipmentId), [sources, equipmentId]);
  const localFrames = useSensorProjectionFrames(equipmentId ? sensors.filter((sensor) =>
    (sensor.textureProjection?.equipmentId ?? sensor.equipmentIds?.[0]) === equipmentId) : [], false, { live: false });
  const connected = JSON.stringify(sources.map((s) => s.key));
  const active = JSON.stringify(selected.filter((s) => !s.sample).map((s) => s.key));
  useEffect(() => {
    // Skip the discarded first mount in Strict Mode.
    let cancelled = false;
    queueMicrotask(() => { if (!cancelled) cache.sync(JSON.parse(connected), JSON.parse(active)); });
    return () => { cancelled = true; };
  }, [cache, connected, active]);
  useEffect(() => () => cache.dispose(), [cache]);
  const value = useMemo(() => ({
    refresh(sensorId, kind = "VISION") {
      const source = selected.find((s) => s.kind === kind && s.sensorId === sensorId);
      if (source) return cache.refresh(source.key);
    },
    frames: [...localFrames, ...selected.flatMap(({ key, bindingId, kind, sensorId }) => {
      const frame = snapshots.get(key);
      return frame ? [{ ...frame, bindingId, kind, sensorId }] : [];
    })],
  }), [cache, localFrames, selected, snapshots]);
  return <EditorVisionFrames.Provider value={value}>{children}</EditorVisionFrames.Provider>;
}
