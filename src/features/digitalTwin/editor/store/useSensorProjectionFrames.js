import { useEffect, useState } from "react";
import { getSensorFrame, monitoringApiBase } from "../api/monitoringClient";
import { activeVisionSample } from "../model/sensorImageTransform";
import { activeThermalSample, loadThermalSample } from "../model/thermalFrame";
import { fetchProjectionFrames, nextSensorFrameDelay, sensorFramePollMs } from "../model/sensorFramePolling.js";
import { reportCommunicationError } from "../../../portal/viewer/viewerCommunication.js";

const pollMs = sensorFramePollMs(import.meta.env?.VITE_SENSOR_FRAME_POLL_MS);

export default function useSensorProjectionFrames(sensors = [], suspended = false, { live = true, diagnostics = false } = {}) {
  // Moving a sensor must neither restart requests nor reload its scene.
  const key = JSON.stringify(sensors.filter((sensor) => sensor.textureProjection?.enabled).flatMap((sensor) => {
    const kind = sensor.textureProjection.kind === "THERMAL" ? "THERMAL" : "VISION";
    const sample = kind === "THERMAL" && activeThermalSample(sensor);
    if (sample) return [[sensor.id, sensor.serverSensorId, kind, sample.loadedAt]];
    return live && monitoringApiBase && sensor.serverSensorId && sensor.dataSource !== "DEMO" && !(kind === "VISION" && activeVisionSample(sensor))
      ? [[sensor.id, sensor.serverSensorId, kind, null]] : [];
  }));
  const [state, setState] = useState({ key: "", frames: [] });
  useEffect(() => {
    if (suspended) return undefined;
    const selected = JSON.parse(key);
    if (!selected.length) return;
    const controller = new AbortController(); let timer;
    async function refresh() {
      const startedAt = performance.now();
      const responses = new Map();
      const results = await fetchProjectionFrames(selected, { getFrame: (id, kind) => getSensorFrame(id, controller.signal, kind,
        diagnostics ? (response) => responses.set(String(id), response) : undefined),
        loadSample: loadThermalSample, onError: (error) => reportCommunicationError(error, { signal: controller.signal }) });
      if (controller.signal.aborted) return;
      setState({ key, frames: results.map((value) => ({ ...value, quality: value.quality ?? "GOOD",
        ...(diagnostics && { response: responses.get(String(value.sensorId)) }) })) });
      if (selected.some((item) => !item[3])) timer = setTimeout(refresh, nextSensorFrameDelay(pollMs, performance.now() - startedAt));
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [key, suspended, diagnostics]);
  return !suspended && state.key === key ? state.frames : [];
}
