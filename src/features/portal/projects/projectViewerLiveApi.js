import { assertProjectId, isRecord, projectApiBase, projectRequest } from "./projectConfigurationApi.js";
import { equipmentPath, monitoringApiBase, monitoringRequest } from "../../digitalTwin/editor/api/monitoringClient.js";
import { connectionRows } from "../../digitalTwin/editor/model/sensorConnections.js";
import { syncFrameClock } from "../../digitalTwin/editor/model/sensorFrameClock.js";
import { ULTRASOUND, ultrasoundLevel, ultrasoundUnit } from "../../digitalTwin/editor/model/ultrasonicLevels.js";
import { alarmDescription } from "../../digitalTwin/editor/model/roiAlarms.js";
import { serverAlarmId } from "../../digitalTwin/editor/model/monitoringContract.js";
import { isHeldReading } from "../../digitalTwin/editor/model/observationReadings.js";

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

export async function loadEnclosureSnapshot(enclosureUid, viewType, projectId, equipmentId, signal, serverProjectId) {
  if (typeof enclosureUid !== "string" || !enclosureUid || !["VISION", "THERMAL", "ULTRASONIC"].includes(viewType)
    || typeof projectId !== "string" || !projectId.trim() || typeof equipmentId !== "string" || !equipmentId.trim()) {
    throw new Error("함체 관측 요청을 확인해 주세요.");
  }
  assertProjectId(projectId);
  const startedAt = Date.now();
  const query = new URLSearchParams({ view_type: viewType });
  const response = await monitoringRequest(`${equipmentPath(projectId, equipmentId)}/snapshot?${query}`, {
    signal, cache: "no-store",
  });
  const result = isRecord(response?.data) ? response.data : response;
  // The equipment mapping uses the external ID, but the snapshot can return the saved project UUID.
  if ((result?.projectId != null && result.projectId !== projectId && result.projectId !== serverProjectId)
    || (result?.equipmentId != null && result.equipmentId !== equipmentId)
    || (result?.view?.view_type != null && result.view.view_type !== viewType)
    || (result?.enclosure && (!isRecord(result.enclosure) || result.enclosure.uid !== enclosureUid))
    || (result?.enclosureUid != null && result.enclosureUid !== enclosureUid) || !Array.isArray(result?.slots)
    || (!Array.isArray(result?.observations) && !Array.isArray(result?.readings)) || (result.alarms != null && !Array.isArray(result.alarms))
    || !Number.isFinite(Date.parse(result?.server_time))) {
    throw new Error("서버의 함체 스냅샷 형식을 확인해 주세요.");
  }
  if (!signal?.aborted && monitoringApiBase && new URL(monitoringApiBase, globalThis.location?.origin).origin
    === new URL(projectApiBase, globalThis.location?.origin).origin) {
    syncFrameClock(result.server_time, startedAt, Date.now());
  }
  return result;
}

export async function loadEquipmentAlarms(projectId, equipmentId, signal) {
  const response = await monitoringRequest(`${equipmentPath(projectId, equipmentId)}/alarms`, { signal, cache: "no-store" });
  const result = response?.data ?? response;
  if (!Array.isArray(result?.alarms) || (result.equipmentId != null && result.equipmentId !== equipmentId)) {
    throw new Error("서버의 설비 알림 목록을 확인해 주세요.");
  }
  return result.alarms;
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

// A server reading can contain the alarm ID and triggering statistic before /alarms catches up.
function readingsByAlarm(measurements) {
  const linked = new Map();
  for (const row of measurements) {
    const alarmId = serverAlarmId(row);
    if (row.dataSource !== "SERVER" || alarmId == null || isHeldReading(row)) continue;
    const rules = Array.isArray(row.triggeredRules) ? row.triggeredRules : [];
    const rule = rules.find((entry) => entry?.severity === row.configuredLevel) ?? rules[0];
    const previous = linked.get(String(alarmId));
    if (previous && Date.parse(previous.measuredAt) >= Date.parse(row.measuredAt)) continue;
    linked.set(String(alarmId), { alarmId, roiId: row.roiId, measurementId: row.measurementId, revision: row.revision,
      sensorId: row.sensorId ?? row.sensor_id, sensorIds: row.sensorIds ?? row.sensor_ids, dbOffset: row.dbOffset ?? row.db_offset,
      metric: row.metric, measuredAt: row.measuredAt, rule, unit: row.unit ?? row.spectrum?.levelUnit, value: rule?.value ?? row.temperatureSummary?.[rule?.statistic] ?? row.value,
      severity: rule?.severity ?? row.configuredLevel, state: row.alarmState ?? "OPEN" });
  }
  return linked;
}

// A single enclosure alarm can occur in more than one camera snapshot. ACK and CLEAR take precedence.
export function enclosureAlarms(equipmentId, snapshots, alarmList = [], observationPoints = [],
  measurements = normalizeEnclosureRoiMeasurements(equipmentId, snapshots, observationPoints), sensors = []) {
  const events = new Map();
  const cleared = new Set();
  const points = observationPoints.filter((point) => point.equipmentId === equipmentId);
  const linked = readingsByAlarm(measurements);
  for (const alarm of [...linked.values(), ...snapshots.flatMap((snapshot) => snapshot.alarms ?? []), ...alarmList]) {
    if (!alarm || (alarm.equipmentId ?? alarm.equipment_id ?? equipmentId) !== equipmentId) continue;
    const reading = linked.get(String(alarm.alarmId ?? alarm.alarm_id ?? alarm.id));
    const alarmId = reading?.alarmId ?? alarm.alarmId ?? alarm.alarm_id;
    const serverId = alarmId ?? alarm.id;
    const occurredAt = alarm.occurred_at ?? alarm.occurredAt ?? alarm.opened_at ?? alarm.raised_at ?? alarm.time;
    const feId = alarm.feRoiId ?? alarm.fe_roi_id ?? alarm.roiId ?? reading?.roiId;
    const serverRoiId = alarm.serverRoiId ?? alarm.server_roi_id ?? alarm.roi_id;
    const point = points.find((item) => item.id === feId)
      ?? points.find((item) => item.serverRoiId != null && String(item.serverRoiId) === String(serverRoiId ?? feId));
    const roiId = point?.id ?? feId ?? serverRoiId;
    const severity = alarmLevels[alarm.severity];
    const message = alarm.message ?? alarm.description ?? alarm.title;
    // A display key is never sent as a device alarm ID.
    const id = JSON.stringify([equipmentId, serverId == null ? [occurredAt, roiId, message, severity] : String(serverId)]);
    const state = alarm.state ?? alarm.status;
    if (alarm.clearedAt || alarm.cleared_at || ["CLEARED", "CLOSED", "RESOLVED"].includes(state)) {
      cleared.add(id);
      events.delete(id);
      continue;
    }
    // FE alarm rows can omit state and supply only occurredAt and acknowledgedAt.
    if (!severity || cleared.has(id) || events.get(id)?.acknowledgedAt
      || (state == null ? serverId == null || !Number.isFinite(Date.parse(occurredAt))
        : !["OPEN", "ACTIVE", "ACKED", "ACKNOWLEDGED"].includes(state))) continue;
    const measurementId = alarm.measurementId ?? alarm.measurement_id ?? reading?.measurementId;
    const item = point?.measurements?.find((m) => m.id === measurementId);
    const rawMetric = alarm.rule?.metric ?? alarm.metric ?? reading?.metric ?? item?.metric;
    const temperatureStat = { "temperature.max": "max", "temperature.min": "min", "temperature.avg": "average" }[rawMetric];
    const metric = temperatureStat ? "TEMPERATURE" : rawMetric;
    const statistic = alarm.statistic ?? alarm.rule?.statistic ?? temperatureStat ?? reading?.rule?.statistic;
    let threshold = alarm.threshold ?? alarm.rule?.threshold ?? reading?.rule?.threshold;
    const operator = alarm.operator ?? alarm.rule?.operator ?? reading?.rule?.operator;
    let value = alarm.value ?? reading?.value;
    let unit = alarm.unit ?? reading?.unit ?? (item?.unit || undefined);
    if (metric === ULTRASOUND) {
      const target = ultrasoundUnit(item);
      const raw = { equipmentId, value, unit: alarm.unit ?? reading?.unit ?? "dB",
        sensorId: alarm.sensorId ?? alarm.sensor_id ?? reading?.sensorId, sensorIds: alarm.sensorIds ?? alarm.sensor_ids ?? reading?.sensorIds,
        dbOffset: alarm.dbOffset ?? alarm.db_offset ?? reading?.dbOffset };
      const level = ultrasoundLevel(raw, target, sensors);
      const configured = item?.rules?.find((rule) => (item.metric === ULTRASOUND || rule.metric === ULTRASOUND)
        && rule.operator === operator && rule.threshold === threshold);
      const thresholdUnit = alarm.thresholdUnit ?? alarm.rule?.unit ?? reading?.rule?.unit ?? (configured ? target : raw.unit);
      const limit = ultrasoundLevel({ ...raw, value: threshold, unit: thresholdUnit }, target, sensors);
      value = level.value;
      unit = level.unit;
      threshold = limit.unit === unit ? limit.value : null;
    }
    const detail = alarmDescription({ metric, statistic, name: item?.name,
      value, displayValue: metric === ULTRASOUND ? undefined : alarm.displayValue, unit, threshold, operator });
    const roiName = point?.name ?? alarm.roiName ?? alarm.roi_name;
    events.set(id, {
      id, serverId, alarmId, equipmentId, severity, occurredAt, roiId, message: message ?? detail, dataSource: "SERVER",
      metric, statistic, measurementId, revision: alarm.roiRevision ?? alarm.roi_revision ?? alarm.revision ?? reading?.revision,
      detail: detail && (threshold != null || metric === ULTRASOUND) ? detail : null,
      roiName, operator, threshold, value, name: roiName ?? alarm.name ?? alarm.title,
      acknowledgedAt: alarm.acknowledged_at ?? alarm.acked_at ?? alarm.acknowledgedAt ?? (["ACKED", "ACKNOWLEDGED"].includes(state) ? true : null),
    });
  }
  return [...events.values()];
}

export function summarizeEnclosure(equipmentId, snapshots, sensorBindings, alarmList, observationPoints = []) {
  const slots = snapshots.flatMap((item) => item.slots);
  const measurements = normalizeEnclosureRoiMeasurements(equipmentId, snapshots, observationPoints);
  const alarms = enclosureAlarms(equipmentId, snapshots, alarmList, observationPoints, measurements, sensorBindings);
  const observations = snapshots.flatMap((item) => [
    ...(Array.isArray(item.observations) ? item.observations : []),
    ...(Array.isArray(item.readings) ? item.readings : []),
  ]);
  const serverTime = snapshots[0]?.server_time ?? null;
  const severity = alarms.some((item) => item.severity === "DANGER") ? "DANGER"
    : alarms.some((item) => item.severity === "WARNING") ? "WARNING" : null;
  const measuredAt = observations.map((item) => item.time ?? item.measuredAt ?? item.measured_at).filter((value) => Number.isFinite(Date.parse(value)))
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
  return { equipment, sensors, alarms, measurements };
}

function pointServerRoiIds(point) {
  return point.serverRoiId == null || !String(point.serverRoiId).trim() ? [] : [String(point.serverRoiId).trim()];
}

// Enclosure observation rows use backend ROI IDs. Translate only an explicit
// serverRoiId mapping saved with the FE point; never
// match by name, list order, or a sensor-wide latest value.
export function normalizeEnclosureRoiMeasurements(equipmentId, snapshots, observationPoints = []) {
  const mappings = new Map();
  const pointsByFeId = new Map();
  for (const point of observationPoints) {
    if (point.equipmentId !== equipmentId || typeof point.id !== "string") continue;
    pointsByFeId.set(point.id, point);
    for (const id of pointServerRoiIds(point)) mappings.set(id, point);
  }
  const rows = new Map();
  const observationRows = snapshots.flatMap((snapshot) => [
    ...(Array.isArray(snapshot.readings) ? snapshot.readings : []),
    ...(Array.isArray(snapshot.observations) ? snapshot.observations : []),
  ].map((observation) => ({ observation, rois: snapshot.rois })));
  for (const { observation, rois } of observationRows) {
    const candidates = Array.isArray(observation?.readings) ? observation.readings
      : Array.isArray(observation?.measurements) ? observation.measurements
        : [observation?.reading ?? observation?.measurement ?? observation];
    for (const candidate of candidates) {
      const row = candidate === observation ? candidate : { ...observation, ...candidate };
      const feRoiId = row?.feRoiId ?? row?.fe_roi_id ?? row?.roiId;
      const explicitPoint = feRoiId == null ? null : pointsByFeId.get(String(feRoiId));
      const serverRoiId = row?.serverRoiId ?? row?.server_roi_id ?? row?.roi_id
        ?? row?.observationPointId ?? row?.observation_point_id
        ?? (!explicitPoint ? row?.roiId : null);
      const serverMappedPoint = serverRoiId == null ? null : mappings.get(String(serverRoiId));
      if (explicitPoint && serverMappedPoint && explicitPoint.id !== serverMappedPoint.id) continue;
      if (explicitPoint && serverRoiId != null && explicitPoint.serverRoiId != null
        && String(explicitPoint.serverRoiId) !== String(serverRoiId)) continue;
      const point = explicitPoint ?? serverMappedPoint;
      const measurementId = row?.measurementId ?? row?.measurement_id;
      const measuredAt = row?.measuredAt ?? row?.measured_at ?? row?.time;
      if (!point || row.equipmentId != null && row.equipmentId !== equipmentId
        || ["DEMO", "SIMULATION", "ROI_JUDGEMENT"].includes(row.dataSource)
        || measurementId == null || !String(measurementId)
        || !Number.isInteger(row.revision) || row.revision !== (point.revision ?? 0)
        || !Number.isFinite(Date.parse(measuredAt))
        || typeof row.metric !== "string") continue;
      const measurement = (point.measurements ?? []).find((item) => String(item.id) === String(measurementId)
        && (item.metric === row.metric || (item.metric === "GENERAL" && ["TEMPERATURE", "ultrasound.db"].includes(row.metric))));
      if (!measurement) continue;
      const geometry = Array.isArray(rois) && rois.find((meta) => meta?.feRoiId === point.id
        && String(meta.measurementId) === String(measurement.id) && meta.metric === row.metric
        && meta.revision === row.revision && (serverRoiId == null
          || String(meta.serverRoiId ?? meta.roi_id) === String(serverRoiId)));
      const key = JSON.stringify([point.id, measurement.id, row.metric, measuredAt, row.sensorId ?? row.sensor_id ?? null]);
      rows.set(key, { ...row, measuredAt, roiId: point.id, observationPointId: point.id, equipmentId,
        ...(geometry?.geometryStatus ? { geometryStatus: geometry.geometryStatus } : {}),
        measurementId: measurement.id, dataSource: "SERVER",
        serverRoiId: serverRoiId == null ? point.serverRoiId == null ? null : String(point.serverRoiId) : String(serverRoiId),
        ...(row.lastValid !== undefined ? { lastValid: row.lastValid } : {}),
        ...(row.lastValidMeasuredAt ?? row.last_valid_measured_at
          ? { lastValidMeasuredAt: row.lastValidMeasuredAt ?? row.last_valid_measured_at } : {}) });
    }
  }
  return [...rows.values()];
}
