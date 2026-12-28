import { assertProjectId, isRecord, projectApiBase, projectRequest } from "./projectConfigurationApi.js";
import { connectionRows } from "../../digitalTwin/editor/model/sensorConnections.js";
import { syncFrameClock } from "../../digitalTwin/editor/model/sensorFrameClock.js";

export function equipmentMappingPath(projectId, equipmentId) {
  assertProjectId(projectId);
  if (typeof equipmentId !== "string" || !equipmentId) throw new Error("설비 ID를 확인해 주세요.");
  return `/equipment-mappings?${new URLSearchParams({ projectId, equipmentId })}`;
}

export async function loadEquipmentMapping(projectId, equipmentId, signal) {
  let result;
  try { result = await projectRequest(equipmentMappingPath(projectId, equipmentId), { signal }); }
  catch (error) { if (error.status === 404) return null; throw error; }
  if (result?.projectId !== projectId || result.equipmentId !== equipmentId || typeof result.enclosureUid !== "string" || !result.enclosureUid) {
    throw new Error("서버의 설비·함체 매핑을 확인해 주세요.");
  }
  return result.enclosureUid;
}

export async function loadEnclosureSnapshot(enclosureUid, viewType, signal) {
  if (typeof enclosureUid !== "string" || !enclosureUid || !["VISION", "THERMAL", "ULTRASONIC"].includes(viewType)) {
    throw new Error("함체 관측 요청을 확인해 주세요.");
  }
  const startedAt = Date.now();
  const result = await projectRequest(`/enclosures/${encodeURIComponent(enclosureUid)}/snapshot?view_type=${viewType}`, {
    signal, cache: "no-store",
  });
  if (!isRecord(result?.enclosure) || result.enclosure.uid !== enclosureUid || !Array.isArray(result.slots)
    || !Array.isArray(result.observations) || !Array.isArray(result.alarms)
    || !Number.isFinite(Date.parse(result.server_time))) {
    throw new Error("서버의 함체 스냅샷 형식을 확인해 주세요.");
  }
  const monitoringBase = import.meta.env?.VITE_MONITORING_API_BASE?.trim();
  if (!signal?.aborted && monitoringBase && new URL(monitoringBase, globalThis.location?.origin).origin
    === new URL(projectApiBase, globalThis.location?.origin).origin) {
    syncFrameClock(result.server_time, startedAt, Date.now());
  }
  return result;
}

export function viewerEventsUrl(base = projectApiBase) {
  if (!base) throw new Error("프로젝트 API 주소가 설정되지 않았습니다.");
  const url = new URL(`${base}/events`, globalThis.location?.origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.href;
}

export function openViewerEvents() {
  return new WebSocket(viewerEventsUrl());
}

const alarmLevels = { WARNING: "WARNING", MAJOR: "DANGER", CRITICAL: "DANGER", DANGER: "DANGER" };

// A single enclosure alarm can occur in more than one camera snapshot.
export function enclosureAlarms(equipmentId, snapshots) {
  const events = new Map();
  for (const alarm of snapshots.flatMap((snapshot) => snapshot.alarms)) {
    const severity = alarmLevels[alarm.severity];
    if (!severity || !["OPEN", "ACKED"].includes(alarm.state)) continue;
    const serverId = alarm.id ?? alarm.alarm_id ?? alarm.alarmId;
    const occurredAt = alarm.occurred_at ?? alarm.occurredAt ?? alarm.opened_at ?? alarm.raised_at ?? alarm.time;
    const roiId = alarm.roi_id ?? alarm.roiId;
    const message = alarm.message ?? alarm.description ?? alarm.title;
    // A display key is never sent as a device alarm ID.
    const id = JSON.stringify([equipmentId, serverId == null ? [occurredAt, roiId, message, severity] : String(serverId)]);
    if (events.get(id)?.acknowledgedAt) continue;
    events.set(id, {
      id, serverId, equipmentId, severity, occurredAt, roiId, message, dataSource: "ENCLOSURE",
      name: alarm.name ?? alarm.roi_name ?? alarm.title,
      acknowledgedAt: alarm.acknowledged_at ?? alarm.acked_at ?? alarm.acknowledgedAt ?? (alarm.state === "ACKED" ? true : null),
    });
  }
  return [...events.values()];
}

export function summarizeEnclosure(equipmentId, snapshots, sensorBindings) {
  const slots = snapshots.flatMap((item) => item.slots);
  const alarms = enclosureAlarms(equipmentId, snapshots);
  const observations = snapshots.flatMap((item) => item.observations);
  const serverTime = snapshots[0]?.server_time ?? null;
  const severity = alarms.some((item) => item.severity === "DANGER") ? "DANGER"
    : alarms.some((item) => item.severity === "WARNING") ? "WARNING" : null;
  const measuredAt = observations.map((item) => item.time).filter((value) => Number.isFinite(Date.parse(value)))
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
  const age = measuredAt ? Date.now() - Date.parse(measuredAt) : Infinity;
  const freshObservation = age >= -5000 && age <= 60000;
  const viewReady = snapshots.some((item) => item.view?.status === "READY");
  const status = severity || (viewReady && freshObservation ? "NORMAL" : "NO_DATA");
  const equipment = { equipmentId, status, measuredAt: severity ? serverTime : status === "NORMAL" ? measuredAt : null,
    quality: status === "NO_DATA" ? "NO_DATA" : "GOOD", staleAfterMs: 60000 };
  const sensors = sensorBindings.flatMap((binding) => {
    if (!binding.equipmentIds?.includes(equipmentId)) return [];
    const matches = connectionRows(binding).map(({ serverSensorId }) => serverSensorId == null
      ? undefined : slots.find((item) => String(item.sensor_id) === String(serverSensorId)));
    const priority = ["FAULT", "OFFLINE", "UNREGISTERED", "UNKNOWN", "ONLINE"];
    const statuses = matches.map((slot) => priority.includes(slot?.status) ? slot.status : "UNKNOWN");
    const reported = matches.some(Boolean);
    return [{ bindingId: binding.id, equipmentId,
      connectionStatus: priority.find((status) => statuses.includes(status)) ?? "UNKNOWN",
      measuredAt: reported ? serverTime : null, quality: reported ? "GOOD" : "NO_DATA", staleAfterMs: 60000 }];
  });
  return { equipment, sensors, alarms };
}

function pointServerRoiIds(point) {
  return typeof point.serverRoiId === "string" && point.serverRoiId.trim() ? [point.serverRoiId.trim()] : [];
}

// Enclosure observation rows use backend ROI IDs. Translate only an explicit
// serverRoiId mapping saved with the FE point; never
// match by name, list order, or a sensor-wide latest value.
export function normalizeEnclosureRoiMeasurements(equipmentId, snapshots, observationPoints = []) {
  const mappings = new Map();
  for (const point of observationPoints) {
    if (point.equipmentId !== equipmentId || typeof point.id !== "string") continue;
    for (const id of pointServerRoiIds(point)) mappings.set(id, point);
  }
  const rows = new Map();
  for (const observation of snapshots.flatMap((snapshot) => snapshot.observations ?? [])) {
    const candidates = Array.isArray(observation?.readings) ? observation.readings
      : Array.isArray(observation?.measurements) ? observation.measurements
        : [observation?.reading ?? observation?.measurement ?? observation];
    for (const candidate of candidates) {
      const row = candidate === observation ? candidate : { ...observation, ...candidate };
      const serverRoiId = row?.roiId ?? row?.roi_id ?? row?.observationPointId ?? row?.observation_point_id;
      const point = serverRoiId == null ? null : mappings.get(String(serverRoiId));
      if (!point || typeof row.measurementId !== "string" || !row.measurementId
        || !Number.isInteger(row.revision) || row.revision !== (point.revision ?? 0)
        || !Number.isFinite(Date.parse(row.measuredAt))
        || typeof row.metric !== "string") continue;
      const measurement = (point.measurements ?? []).find((item) => item.id === row.measurementId
        && item.metric === row.metric);
      if (!measurement) continue;
      const key = JSON.stringify([point.id, measurement.id, row.metric, row.measuredAt, row.sensorId ?? null]);
      rows.set(key, { ...row, roiId: point.id, observationPointId: point.id, equipmentId,
        measurementId: measurement.id, dataSource: "SERVER",
        serverRoiId: String(serverRoiId) });
    }
  }
  return [...rows.values()];
}
