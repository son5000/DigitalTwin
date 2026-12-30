import { connectionFor, deviceCapabilities, isSyntheticUltrasonic } from "../../digitalTwin/editor/model/sensorConnections.js";
import { validateTelemetry } from "../../digitalTwin/editor/model/monitoringContract.js";

// Measured positions remain separate from directional estimates.
export function ultrasonicHotspots(equipmentId, snapshot) {
  if (!Array.isArray(snapshot?.hotspots) || (snapshot.equipmentId && snapshot.equipmentId !== equipmentId)) return [];
  if (snapshot.ultrasonicLocalization?.version === 1) {
    // Preserve the server's source and confidence. Placement and validity are checked with the active model.
    return validateTelemetry({ equipmentId, hotspots: snapshot.hotspots }, equipmentId).hotspots
      .filter((item) => item.equipmentId === equipmentId);
  }
  return validateTelemetry({ equipmentId, hotspots: snapshot.hotspots }, equipmentId).hotspots
    .filter((item) => item.equipmentId === equipmentId && !isSyntheticUltrasonic(item)
      && item.dataSource !== "SIMULATION" && item.dataSource !== "DEMO");
}

// CH1 = -90°, forward = 0°, CH8 = +90°. Keep a scan bearing distinct from a measured DOA.
function arrayBearings(row) {
  if (isSyntheticUltrasonic(row) || row.dataSource === "SIMULATION" || row.dataSource === "DEMO") return [];
  const source = row.sourceAngleDeg ?? row.source_angle_deg;
  const angleMeaning = source != null ? "SOURCE_DOA" : row.angleMeaning ?? row.angle_meaning ?? "UNSPECIFIED";
  if (!["SOURCE_DOA", "SCAN_OR_CONFIGURED_DIRECTION_NOT_SOURCE_DOA", "UNSPECIFIED"].includes(angleMeaning)) return [];
  if (source == null && !/^(deg|degrees|°)$/i.test(row.angleUnit ?? row.angle_unit ?? "deg")) return [];
  const values = source ?? row.angles ?? row.angle;
  return (Array.isArray(values) ? values : [values]).flatMap((value) => {
    const bearingDeg = value?.angle ?? value;
    return Number.isFinite(bearingDeg) && Math.abs(bearingDeg) <= 90 ? [{ bearingDeg, angleMeaning }] : [];
  });
}

// The device ID identifies a sensor, not a position or an ROI.
export function ultrasonicSources(equipmentId, uid, snapshots, bindings) {
  if (!uid) return [];
  const snapshot = snapshots.find((s) => s.view?.view_type === "ULTRASONIC") ?? snapshots[0];
  if (!snapshot) return [];
  const sources = new Map();
  for (const binding of bindings) {
    if (!binding.equipmentIds?.includes(equipmentId) || !deviceCapabilities(binding).includes("ULTRASONIC")) continue;
    const connection = connectionFor(binding, "ULTRASONIC");
    if (!connection?.serverSensorId || connection.dataSource === "DEMO") continue;
    const sensorId = String(connection.serverSensorId);
    if (sources.has(sensorId)) continue;
    const synthetic = isSyntheticUltrasonic(connection);
    const source = ultrasonicSource(snapshot, equipmentId, uid, sensorId, synthetic);
    if (source) sources.set(sensorId, { ...source, name: binding.name });
  }
  return [...sources.values()];
}

export function ultrasonicSource(snapshot, equipmentId, uid, sensorId, synthetic) {
  const slot = snapshot.slots.find((s) => s.sensor_type === "ULTRASONIC" && String(s.sensor_id) === sensorId);
  if (slot?.slot_id == null) return null;
  const slotId = String(slot.slot_id);
  const rows = [...(snapshot.readings ?? []), ...(snapshot.observations ?? [])];
  let latestTime = -Infinity;
  const directions = new Map();
  const readings = rows.flatMap((observation) => {
    const sourceSensorId = observation.sensor_id ?? observation.sensorId;
    const sourceSlotId = observation.slot_id ?? observation.slotId;
    if (sourceSensorId == null && sourceSlotId == null) return [];
    if (sourceSensorId != null && String(sourceSensorId) !== sensorId) return [];
    if (sourceSlotId != null && String(sourceSlotId) !== slotId) return [];
    const measuredAt = observation.time ?? observation.measuredAt ?? observation.measured_at;
    const value = observation.level_db ?? observation.levelDb ?? (["US_LEVEL_DB", "ultrasound.db"].includes(observation.metric) ? observation.value : null);
    const bins = Array.isArray(observation.spectrum) ? observation.spectrum : observation.spectrum?.bins;
    const time = Date.parse(measuredAt);
    if (!Number.isFinite(time)) return [];
    const staleAfterMs = observation.staleAfterMs ?? observation.stale_after_ms;
    // Some devices return one row per beam. Only combine the latest frame.
    if (!synthetic && time >= latestTime && (observation.kind === "US_DETECTION" || observation.angle != null
      || observation.angles != null || observation.sourceAngleDeg != null || observation.source_angle_deg != null)) {
      if (time > latestTime) directions.clear();
      latestTime = time;
      for (const angle of arrayBearings(observation)) {
        directions.set(angle.bearingDeg, { ...angle, sensorId, quality: observation.quality, measuredAt, staleAfterMs });
      }
    }
    if (!Number.isFinite(value) && !(Array.isArray(bins) && bins.length)) return [];
    const pointId = observation.roi_id ?? observation.serverRoiId ?? observation.feRoiId ?? observation.roiId ?? observation.observationPointId;
    return [{ equipmentId, sensorId, pointId, roiId: pointId, revision: observation.revision,
      measurementId: observation.measurement_id ?? observation.measurementId, metric: "ultrasound.db",
      value: Number.isFinite(value) ? value : null, unit: observation.unit ?? observation.spectrum?.levelUnit ?? "dB", quality: observation.quality, measuredAt,
      dbOffset: observation.dbOffset ?? observation.db_offset,
      staleAfterMs,
      waveformUnavailableReason: observation.waveformUnavailableReason ?? observation.waveform_unavailable_reason ?? null,
      dataSource: "SERVER", synthetic, spectrum: observation.spectrum, waveform: observation.waveform }];
  }).sort((a, b) => Date.parse(b.measuredAt) - Date.parse(a.measuredAt));
  return { equipmentId, uid, slotId, sensorId, synthetic, status: slot.status, readings, directions: [...directions.values()] };
}
