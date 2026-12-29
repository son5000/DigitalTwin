import test from "node:test";
import assert from "node:assert/strict";
import { equipmentMappingPath, normalizeEnclosureRoiMeasurements, summarizeEnclosure, viewerEventsUrl } from "../src/features/portal/projects/projectViewerLiveApi.js";
import { hasNewAlarm, pendingAlarms } from "../src/features/digitalTwin/editor/model/viewerAlarms.js";
import { observationReadings } from "../src/features/digitalTwin/editor/model/observationReadings.js";

test("LED HELD 품질은 현재 상태를 확정하지 않고 보류 사유와 마지막 유효값을 보존한다", () => {
  const measurement = { id: "m", metric: "vision.ledState", sensorId: "led", analysisConfig: { detectionMode: "ON_OFF" } };
  const point = { id: "p", equipmentId: "e", revision: 1, measurements: [measurement] };
  const reading = { roiId: "p", measurementId: "m", metric: measurement.metric, sensorId: "4", revision: 1,
    measuredAt: "2026-12-29T01:00:00Z", quality: "HELD", reason: "흐린 영상", lastValid: 0 };
  const rows = normalizeEnclosureRoiMeasurements("e", [{ readings: [reading] }], [point]);
  const [row] = observationReadings(point, [{ id: "led", serverSensorId: "4" }], rows, Date.parse(reading.measuredAt));
  assert.equal(row.quality, "HELD");
  assert.equal(row.resultStatus, "HELD");
  assert.equal(row.value, null);
  assert.equal(row.state.label, "판독 보류");
  assert.equal(row.reason, reading.reason);
  assert.equal(row.lastValid, 0);
});

test("경고 패널은 신규·상향 이벤트에 열리고 미확인 최고 등급만 강조한다", () => {
  const warning = { id: "a", severity: "WARNING" };
  const danger = { id: "b", severity: "DANGER" };
  const initial = pendingAlarms([warning]);
  assert.equal(hasNewAlarm(new Map(), initial.levels), true);
  assert.equal(hasNewAlarm(initial.levels, pendingAlarms([{ ...warning }]).levels), false);
  assert.equal(hasNewAlarm(initial.levels, pendingAlarms([{ ...warning, severity: "DANGER" }]).levels), true);
  const both = pendingAlarms([danger, warning]);
  assert.equal(hasNewAlarm(initial.levels, both.levels), true);
  assert.equal(both.severity, "DANGER");
  const remaining = pendingAlarms([{ ...danger, acknowledgedAt: "2026-01-01" }, warning]);
  assert.equal(remaining.severity, "WARNING");
  assert.equal(hasNewAlarm(both.levels, remaining.levels), false);
  assert.equal(pendingAlarms([{ ...warning, acknowledgedAt: true }, { id: "c", severity: "NORMAL" }]).severity, undefined);
});

test("함체 경고는 보기별 중복과 확인·해제 이벤트를 구분한다", () => {
  const open = { state: "OPEN", severity: "MAJOR", alarm_id: 27, roi_id: "roi1" };
  const view = { slots: [], observations: [], alarms: [open, { id: 29, state: "CLOSED", severity: "WARNING" }] };
  const { alarms } = summarizeEnclosure("eq", [view, view], []);
  assert.equal(alarms.length, 1);
  assert.equal(alarms[0].serverId, 27);
  assert.equal(alarms[0].roiId, "roi1");
  assert.equal(pendingAlarms(alarms).severity, "DANGER");
  const ack = { ...view, alarms: [{ ...open, state: "ACKED" }] };
  assert.equal(pendingAlarms(summarizeEnclosure("eq", [ack, view], []).alarms).severity, undefined);
});

test("viewer live connections use backend equipment mapping and WebSocket paths", () => {
  assert.equal(equipmentMappingPath("project/a", "pump 1"), "/equipment-mappings?projectId=project%2Fa&equipmentId=pump+1");
  assert.equal(viewerEventsUrl("https://checklab.co.kr/api/v1"), "wss://checklab.co.kr/api/v1/events");
  assert.throws(() => equipmentMappingPath("project-a", ""));
});

test("active backend alarms and slot states map only to their saved equipment and sensor IDs", () => {
  const snapshot = { server_time: new Date().toISOString(), slots: [{ sensor_id: "42", status: "FAULT" }],
    alarms: [{ state: "OPEN", severity: "CRITICAL" }], observations: [] };
  const bindings = [{ id: "binding-1", serverSensorId: "42", equipmentIds: ["pump-1"] }];
  const result = summarizeEnclosure("pump-1", [snapshot], bindings);
  assert.equal(result.equipment.status, "DANGER");
  assert.deepEqual(result.sensors.map((item) => [item.bindingId, item.connectionStatus]), [["binding-1", "FAULT"]]);
  assert.equal(summarizeEnclosure("pump-2", [], bindings).equipment.status, "NO_DATA");
});

test("an online slot alone does not fabricate a normal equipment measurement", () => {
  const snapshot = { server_time: new Date().toISOString(), slots: [{ sensor_id: "42", status: "ONLINE" }],
    alarms: [], observations: [] };
  assert.equal(summarizeEnclosure("pump-1", [snapshot], []).equipment.status, "NO_DATA");
});

test("a fresh observation is not shown as normal before its view is configured", () => {
  const snapshot = { server_time: new Date().toISOString(), view: { status: "MAPPING_REQUIRED" }, slots: [],
    alarms: [], observations: [{ kind: "THERMAL_STATS", time: new Date().toISOString(), values: { max: 40 } }] };
  assert.equal(summarizeEnclosure("pump-1", [snapshot], []).equipment.status, "NO_DATA");
  snapshot.view.status = "READY";
  assert.equal(summarizeEnclosure("pump-1", [snapshot], []).equipment.status, "NORMAL");
});

test("a split sensor reports one placement with the worst connection state", () => {
  const bindings = [{ id: "multi", equipmentIds: ["pump-1"], capabilities: ["ULTRASONIC", "VISION"],
    capabilityConnections: { ULTRASONIC: { serverSensorId: "1" }, VISION: { serverSensorId: "2" } } }];
  const snapshot = { slots: [{ sensor_id: 1, status: "ONLINE" }], observations: [], alarms: [] };
  const status = () => summarizeEnclosure("pump-1", [snapshot], bindings).sensors.map((row) => row.connectionStatus);
  assert.deepEqual(status(), ["UNKNOWN"]);
  snapshot.slots.push({ sensor_id: 2, status: "FAULT" });
  assert.deepEqual(status(), ["FAULT"]);
});

test("ROI snapshot readings map only through an explicit server ROI ID and matching measurement revision", () => {
  const point = { id: "ROI_local", equipmentId: "pump-1", revision: 3, serverRoiId: "47",
    measurements: [{ id: "measurement-1", metric: "vision.ledState" }] };
  const row = { roiId: "47", revision: 3, measurementId: "measurement-1", metric: "vision.ledState",
    sensorId: "camera-4", measuredAt: "2026-12-28T01:00:00.000Z", quality: "GOOD", colorKey: "RED" };
  const snapshots = [{ observations: [row, { ...row, roiId: "48" }, { ...row, revision: 2 }] }];
  assert.deepEqual(normalizeEnclosureRoiMeasurements("pump-1", snapshots, [point]), [{
    ...row, roiId: "ROI_local", observationPointId: "ROI_local", equipmentId: "pump-1",
    dataSource: "SERVER", serverRoiId: "47",
  }]);
});
