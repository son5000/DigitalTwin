import { connectionFor } from "../model/sensorConnections.js";
import { textureAssetRepository } from "../api/textureAssetRepository.js";
import { useEffect, useMemo, useState } from "react";
import { getSensorFrame, monitoringApiBase } from "../api/monitoringClient";
import { activeVisionSample } from "../model/sensorImageTransform";
import { activeThermalSample, loadThermalSample } from "../model/thermalFrame";
import { fetchProjectionFrames, nextSensorFrameDelay, sensorFramePollMs } from "../model/sensorFramePolling.js";
import { reportCommunicationError } from "../../../portal/viewer/viewerCommunication.js";

const pollMs = sensorFramePollMs(import.meta.env?.VITE_SENSOR_FRAME_POLL_MS);

export default function useSensorProjectionFrames(sensors = [], suspended = false, { live = true, diagnostics = false, uploads = true } = {}) {
  const uploadKey = JSON.stringify(uploads && !suspended ? sensors.flatMap((sensor) => {
    const assetId = sensor.textureProjection?.enabled && sensor.textureProjection.kind === "VISION" && activeVisionSample(sensor)?.textureAssetId;
    return assetId ? [[sensor.id, assetId]] : [];
  }) : []);
  const [images, setImages] = useState({ key: "", frames: [] });
  useEffect(() => {
    const entries = JSON.parse(uploadKey);
    if (!entries.length) return;
    let disposed = false;
    const urls = [];
    void Promise.all(entries.map(async ([bindingId, textureAssetId]) => {
      const frame = { bindingId, textureAssetId, kind: "VISION", sample: true, dataSource: "UPLOAD" };
      try {
        const asset = await textureAssetRepository.get(textureAssetId);
        if (disposed) return;
        const url = URL.createObjectURL(asset.blob);
        urls.push(url);
        return { ...frame, url, quality: "GOOD", resolution: { width: asset.width, height: asset.height } };
      } catch { return { ...frame, error: "업로드한 이미지를 불러오지 못했습니다.", quality: "ERROR" }; }
    })).then((frames) => { if (!disposed) setImages({ key: uploadKey, frames }); });
    return () => { disposed = true; urls.forEach((url) => URL.revokeObjectURL(url)); };
  }, [uploadKey]);
  // Moving a sensor must neither restart requests nor reload its scene.
  // Disabling the 3D overlay should not disable the camera's temperature readout.
  const key = JSON.stringify(sensors.filter((sensor) => sensor.textureProjection?.enabled || sensor.textureProjection?.kind === "THERMAL").flatMap((sensor) => {
    const kind = sensor.textureProjection.kind === "THERMAL" ? "THERMAL" : "VISION";
    const connection = connectionFor(sensor, kind);
    const sample = kind === "THERMAL" && activeThermalSample(sensor);
    if (sample) return sample.loadedAt ? [[sensor.id, connection.serverSensorId, kind, sample.loadedAt]] : [];
    return live && monitoringApiBase && connection.serverSensorId && connection.dataSource !== "DEMO" && !(kind === "VISION" && activeVisionSample(sensor))
      ? [[sensor.id, connection.serverSensorId, kind, null]] : [];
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
      if (live && selected.some((item) => !item[3])) timer = setTimeout(refresh, nextSensorFrameDelay(pollMs, performance.now() - startedAt));
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [key, suspended, diagnostics, live]);
  return useMemo(() => {
    const frames = !suspended && state.key === key ? state.frames : [];
    return images.key === uploadKey ? [...frames, ...images.frames] : frames;
  }, [suspended, state, key, images, uploadKey]);
}
