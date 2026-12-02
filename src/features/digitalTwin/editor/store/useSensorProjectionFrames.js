import { useEffect, useState } from "react";
import { getSensorFrame, monitoringApiBase } from "../api/monitoringClient";
import { activeVisionSample } from "../model/sensorImageTransform";
import { activeThermalSample, loadThermalSample } from "../model/thermalFrame";
import { nextSensorFrameDelay, sensorFramePollMs } from "../model/sensorFramePolling.js";
import { reportCommunicationError } from "../../../portal/viewer/viewerCommunication.js";

const pollMs = sensorFramePollMs(import.meta.env?.VITE_SENSOR_FRAME_POLL_MS);

export default function useSensorProjectionFrames(sensors = [], suspended = false, { live = true } = {}) {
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
      const results = await Promise.allSettled(selected.map(async ([bindingId, sensorId, kind, loadedAt]) => {
        try {
          if (loadedAt) {
            const temperatureGrid = await loadThermalSample();
            return { bindingId, sensorId, kind, loadedAt, sample: true, dataSource: "SAMPLE", temperatureGrid,
              resolution: { width: temperatureGrid.width, height: temperatureGrid.height } };
          }
          return { ...await getSensorFrame(sensorId, controller.signal, kind), bindingId, kind };
        } catch (error) { reportCommunicationError(error, { signal: controller.signal }); return { bindingId, kind, error: error.message, quality: "ERROR" }; }
      }));
      if (controller.signal.aborted) return;
      setState({ key, frames: results.filter((result) => result.status === "fulfilled").map(({ value }) => ({ ...value, quality: value.quality ?? "GOOD" })) });
      if (selected.some((item) => !item[3])) timer = setTimeout(refresh, nextSensorFrameDelay(pollMs, performance.now() - startedAt));
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [key, suspended]);
  return !suspended && state.key === key ? state.frames : [];
}
