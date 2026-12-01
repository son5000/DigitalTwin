export function sensorFramePollMs(value) {
  const ms = Number(value ?? 2000);
  return Number.isFinite(ms) && ms >= 2000 && ms <= 60000 ? Math.round(ms) : 2000;
}

// Schedule from the last request start, after it has settled. Slow requests
// never overlap, and source timestamps/freshness remain independent of polling.
export function nextSensorFrameDelay(pollMs, elapsedMs) {
  return Math.max(0, pollMs - elapsedMs);
}
