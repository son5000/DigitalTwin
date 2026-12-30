import { assessRules, generalRulesFor, stateLabel } from "./observationProfiles.js";
import { ULTRASOUND, ultrasoundUnit } from "./ultrasonicLevels.js";
import { ROI_METRICS } from "./roiMonitoring.js";

const metricNames = {
  "ultrasound.db": "초음파", "vision.gaugeValue": "게이지", "vision.changePercent": "영상 변화율",
  "vision.switchState": "스위치", "vision.valveState": "밸브", "vision.ledState": "LED",
};
const temperatures = { min: "최저 온도", max: "최고 온도", average: "평균 온도" };
const operators = { gte: "≥", gt: ">", lte: "≤", lt: "<" };
const number = new Intl.NumberFormat("ko-KR", { minimumFractionDigits: 1, maximumFractionDigits: 4 });
const labelFor = (metric, statistic) => metric === "TEMPERATURE" ? temperatures[statistic] ?? "온도" : metricNames[metric];

export function alarmTitle(alarm) {
  if (!alarm.roiId) return alarm.name || "설비";
  const name = alarm.roiName || alarm.name || "관심영역";
  const { metric, operator, value, threshold } = alarm;
  if (["vision.ledState", "vision.switchState", "vision.valveState"].includes(metric)) {
    return `${name} ${metricNames[metric]} 상태 경고`;
  }
  if (Number.isFinite(value) && value === threshold) return `${name} 임계치 도달`;
  if (operator === "gt" || operator === "gte") return `${name} 임계치 초과`;
  if (operator === "lt" || operator === "lte") return `${name} 임계치 미만`;
  if (alarm.dataSource === "SIMULATION") return `${name} 테스트 경고`;
  return `${name} ${labelFor(metric, alarm.statistic) ?? "판정"} 경고`;
}

export function alarmDescription(row) {
  const label = labelFor(row.metric, row.statistic) ?? row.name;
  if (row.displayValue) {
    const config = row.analysisConfig ?? {};
    const normal = Object.keys(config.states ?? {}).filter((code) => config.states[code]?.level === "NORMAL");
    const baseline = normal.length === 1 ? normal[0] : config.referenceState;
    return [label, row.displayValue, baseline && `기준 ${stateLabel(baseline)}`].filter(Boolean).join(" · ");
  }
  if (!Number.isFinite(row.value)) return null;
  const unit = row.unit ?? (row.metric === "TEMPERATURE" ? "°C" : "");
  const current = `${label ?? "측정값"} ${number.format(row.value)}${unit}`;
  if (!Number.isFinite(row.threshold)) return current;
  const difference = row.value - row.threshold;
  return `${current} · 기준 ${operators[row.operator] ?? ""} ${number.format(row.threshold)}${unit} (${difference > 0 ? "+" : ""}${number.format(difference)}${unit === "dBFS" ? "dB" : unit})`;
}

export function roiAlarmCandidates(roi, rows, simulated = false) {
  return rows.flatMap((row) => {
    const severity = row.state?.level;
    if (!["WARNING", "DANGER"].includes(severity) || row.preview || !Number.isFinite(Date.parse(row.measuredAt))) return [];
    const measurementId = row.measurementId ?? row.id;
    const item = roi.measurements?.find((m) => m.id === measurementId);
    const rules = item?.metric === "GENERAL" ? generalRulesFor(item, row.metric, row.statistic) : row.rules ?? [];
    const rule = rules.find((test) => test.severity === severity && assessRules(row.value, [test]).level === severity);
    const key = JSON.stringify([roi.equipmentId, roi.id, roi.revision, measurementId, row.metric, row.statistic, simulated]);
    return [{ key, equipmentId: roi.equipmentId, roiId: roi.id, revision: roi.revision, measurementId, metric: row.metric,
      statistic: row.statistic, name: roi.name, severity, occurredAt: row.measuredAt, simulated,
      operator: rule?.operator, threshold: rule?.threshold, value: row.value,
      serverHoldMessage: simulated ? undefined : row.serverHoldMessage,
      message: alarmDescription({ ...row, threshold: rule?.threshold, operator: rule?.operator }), dataSource: "ROI_JUDGEMENT" }];
  });
}

export function surfaceAlarmCandidates(roi, result, simulated) {
  if (!["WARNING", "DANGER"].includes(result.status)) return [];
  const rows = ROI_METRICS.flatMap(({ id, label, unit }) => {
    const value = result.values[id];
    const rules = roi.rules.filter((rule) => rule.metric === id);
    const state = assessRules(value, rules);
    return state.level === result.status ? [{ metric: id, name: label, value, unit: id === ULTRASOUND ? ultrasoundUnit(roi) : unit, state, rules, measuredAt: result.measuredAt }] : [];
  });
  return roiAlarmCandidates(roi, rows, simulated);
}

function matches(server, local) {
  if (local.simulated || server.roiId !== local.roiId || server.equipmentId !== local.equipmentId) return false;
  if (server.revision != null && server.revision !== local.revision) return false;
  if (server.measurementId != null && local.measurementId != null && server.measurementId !== local.measurementId) return false;
  if (server.metric && server.metric !== "GENERAL" && server.metric !== local.metric) return false;
  return !server.statistic || server.statistic === local.statistic;
}

// Reuse the viewer event key when the server takes over. The actual serverId is kept for ACK.
// A cleared server alarm must not be replaced by the same still-high viewer sample.
export function reconcileRoiAlarms(previous, candidates, serverAlarms) {
  const events = new Map();
  const alarms = serverAlarms.map((server) => {
    const matching = candidates.filter((local) => !events.has(local.key) && matches(server, local));
    const serverKey = `server:${server.id}`;
    const known = previous?.get(serverKey);
    if (matching.length !== 1) {
      if (!known) return server;
      events.set(serverKey, known);
      return { ...server, id: known.id };
    }
    const local = matching[0];
    const prior = previous?.get(local.key);
    const id = known?.id ?? (prior?.server ? server.id : prior?.id ?? server.id);
    const event = { id, server: true };
    events.set(local.key, event);
    events.set(serverKey, event);
    return { ...server, id, name: server.name || local.name, roiName: server.roiName || local.name,
      metric: server.metric ?? local.metric, operator: server.operator ?? local.operator,
      threshold: server.threshold ?? local.threshold, value: server.value ?? local.value,
      message: server.detail ?? local.message ?? server.message };
  });
  for (const local of candidates) {
    if (events.has(local.key)) continue;
    const prior = previous?.get(local.key);
    const event = prior ?? { id: `roi:${local.key}:${local.occurredAt}`, occurredAt: local.occurredAt };
    events.set(local.key, event);
    if (!event.server) alarms.push({ ...local, id: event.id, occurredAt: event.occurredAt });
  }
  return { events, alarms };
}
