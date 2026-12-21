import { isFreshMeasurement } from "./monitoringContract.js";

// Only the live camera clock is adjusted. Never derive an offset from measuredAt.
let offsetMs = 0;
let preciseAt = -Infinity;
const maxRoundTripMs = 2000;
const preferSnapshotMs = 45000;

export function syncFrameClock(serverTime, startedAt, receivedAt, httpDate = null) {
  const elapsed = receivedAt - startedAt;
  if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed > maxRoundTripMs) return;
  const timestamp = typeof serverTime === "string" ? Date.parse(serverTime) : NaN;
  const midpoint = startedAt + elapsed / 2;
  if (Number.isFinite(timestamp)) {
    if (midpoint < preciseAt && preciseAt - midpoint < maxRoundTripMs) return;
    preciseAt = midpoint;
    offsetMs = timestamp - midpoint;
    return;
  }
  // HTTP Date has whole-second precision and may be hidden by CORS.
  if (!httpDate || Math.abs(midpoint - preciseAt) < preferSnapshotMs) return;
  const date = Date.parse(httpDate);
  if (Number.isFinite(date)) offsetMs = date + 500 - midpoint;
}

export function isFreshFrame(frame, now = Date.now()) {
  const live = frame?.dataSource === "SERVER" && !frame.sample;
  return isFreshMeasurement(frame, live ? now + offsetMs : now);
}
