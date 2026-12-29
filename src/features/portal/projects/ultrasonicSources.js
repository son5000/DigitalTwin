import { connectionFor, deviceCapabilities } from "../../digitalTwin/editor/model/sensorConnections.js";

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
    const synthetic = connection.serialNumber?.startsWith("SYNTHETIC-ULTRASONIC-") === true;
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
  const readings = rows.flatMap((observation) => {
    const sourceSensorId = observation.sensor_id ?? observation.sensorId;
    const sourceSlotId = observation.slot_id ?? observation.slotId;
    if (sourceSensorId == null && sourceSlotId == null) return [];
    if (sourceSensorId != null && String(sourceSensorId) !== sensorId) return [];
    if (sourceSlotId != null && String(sourceSlotId) !== slotId) return [];
    const measuredAt = observation.time ?? observation.measuredAt ?? observation.measured_at;
    const value = observation.level_db ?? observation.levelDb ?? (["US_LEVEL_DB", "ultrasound.db"].includes(observation.metric) ? observation.value : null);
    const bins = Array.isArray(observation.spectrum) ? observation.spectrum : observation.spectrum?.bins;
    if ((!Number.isFinite(value) && !(Array.isArray(bins) && bins.length)) || !Number.isFinite(Date.parse(measuredAt))) return [];
    const pointId = observation.roi_id ?? observation.serverRoiId ?? observation.feRoiId ?? observation.roiId ?? observation.observationPointId;
    return [{ equipmentId, sensorId, pointId, roiId: pointId, revision: observation.revision,
      measurementId: observation.measurement_id ?? observation.measurementId, metric: "ultrasound.db",
      value: Number.isFinite(value) ? value : null, unit: observation.unit ?? "dB", quality: observation.quality, measuredAt,
      staleAfterMs: observation.staleAfterMs ?? observation.stale_after_ms,
      waveformUnavailableReason: observation.waveformUnavailableReason ?? observation.waveform_unavailable_reason ?? null,
      dataSource: "SERVER", synthetic, spectrum: observation.spectrum, waveform: observation.waveform }];
  }).sort((a, b) => Date.parse(b.measuredAt) - Date.parse(a.measuredAt));
  return { equipmentId, uid, slotId, sensorId, synthetic, status: slot.status, readings };
}
