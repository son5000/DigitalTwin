export function sensorFramePollMs(value) {
  const ms = Number(value ?? 2000);
  return Number.isFinite(ms) && ms >= 2000 && ms <= 60000 ? Math.round(ms) : 2000;
}

// Schedule from the last request start, after it has settled. Slow requests
// never overlap, and source timestamps/freshness remain independent of polling.
export function nextSensorFrameDelay(pollMs, elapsedMs) {
  return Math.max(0, pollMs - elapsedMs);
}

// Several surface connections can share one physical camera within a project.
// Fetch once per source per cycle; retain each binding ID for ROI/frame matching.
export async function fetchProjectionFrames(selected, { getFrame, loadSample, onError = () => {} }) {
  const requests = new Map();
  return Promise.all(selected.map(async ([bindingId, sensorId, kind, loadedAt]) => {
    const key = JSON.stringify([sensorId, kind, loadedAt]);
    if (!requests.has(key)) requests.set(key, (async () => {
      try {
        if (loadedAt) {
          const temperatureGrid = await loadSample();
          return { sensorId, kind, loadedAt, sample: true, dataSource: "SAMPLE", temperatureGrid,
            resolution: { width: temperatureGrid.width, height: temperatureGrid.height } };
        }
        return { ...await getFrame(sensorId, kind), kind };
      } catch (error) { onError(error); return { kind, error: error.message, quality: "ERROR" }; }
    })());
    return { ...await requests.get(key), bindingId };
  }));
}
