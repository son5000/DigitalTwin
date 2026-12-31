import test from "node:test";
import assert from "node:assert/strict";
import { equipmentMappingPath, normalizeEnclosureRoiMeasurements, summarizeEnclosure, viewerEventsUrl } from "../src/features/portal/projects/projectViewerLiveApi.js";
import { hasNewAlarm, pendingAlarms } from "../src/features/digitalTwin/editor/model/viewerAlarms.js";
import { serverAlarmId } from "../src/features/digitalTwin/editor/model/monitoringContract.js";
import { observationReadings, observationStatus } from "../src/features/digitalTwin/editor/model/observationReadings.js";
import { alarmTitle, reconcileRoiAlarms, roiAlarmCandidates } from "../src/features/digitalTwin/editor/model/roiAlarms.js";
import { mergeRegionReadings, regionReadings, sampleRegionTemperature } from "../src/features/digitalTwin/editor/model/viewerRegionReadings.js";

test("일반 ROI의 서버 보류와 RAW 매핑 상태를 화면 온도와 구분한다", () => {
  const now = Date.now();
  const point = { id: "p", equipmentId: "eq", revision: 4, measurements: [{ id: "m", metric: "GENERAL",
    rules: [{ metric: "TEMPERATURE", statistic: "max", operator: "gte", threshold: 20, severity: "WARNING" }] }] };
  const ids = { serverRoiId: "5", measurementId: "m", revision: 4, metric: "TEMPERATURE" };
  const snapshot = {
    rois: [{ ...ids, feRoiId: "p", revision: 3, geometryStatus: "READY" },
      { ...ids, feRoiId: "p", geometryStatus: "MAPPING_REQUIRED" }],
    observations: [{ ...ids, roiId: "p", measuredAt: new Date(now - 90000).toISOString(),
      status: "HELD", quality: "HELD", reason: "FRAME_UNAVAILABLE", lastValid: null }],
  };
  const rows = normalizeEnclosureRoiMeasurements("eq", [snapshot], [point]);
  const held = observationReadings(point, [], rows, now);
  const max = held.find((item) => item.statistic === "max");
  assert.equal(max.resultStatus, "HELD");
  assert.equal(max.reason, "FRAME_UNAVAILABLE");
  assert.equal(max.geometryStatus, "MAPPING_REQUIRED");
  assert.equal(max.value, null);
  assert.deepEqual(roiAlarmCandidates(point, held), []);
  const local = regionReadings(point, { summary: { min: 22, max: 25, average: 24 }, sources: [],
    measuredAt: new Date(now).toISOString() }, [], {}, [], "model", now);
  const projected = observationReadings(point, [], mergeRegionReadings(rows, local, now), now);
  const peak = projected.find((item) => item.statistic === "max");
  assert.equal(peak.localEstimate, true);
  assert.equal(peak.value, 25);
  assert.equal(peak.geometryStatus, "MAPPING_REQUIRED");
  const [warning] = roiAlarmCandidates(point, projected);
  assert.equal(warning.serverHoldMessage, "서버 판독 보류 — 열화상 영역 매핑 필요");
  assert.equal(serverAlarmId(warning), null);
  assert.equal(serverAlarmId({ id: "display", alarmId: null }), null);
  assert.equal(serverAlarmId({ alarmId: "   " }), null);
  assert.equal(serverAlarmId({ alarmId: "9", dataSource: "ROI_JUDGEMENT" }), null);
});

test("열화상 ROI 실측값으로 뷰어 알림을 띄우고 같은 서버 알림이 도착하면 재알림 없이 교체한다", () => {
  const now = Date.now(), measuredAt = new Date(now).toISOString();
  const point = { id: "p", equipmentId: "eq", name: "온도 변화 감지", revision: 2,
    virtualCameraRegion: { cameraId: "cam", rect: { x: 0, y: 0, width: .5, height: 1 } },
    measurements: [{ id: "m", metric: "GENERAL", rules: [
      { metric: "TEMPERATURE", statistic: "max", operator: "gte", threshold: 20, severity: "WARNING" },
      { metric: "ultrasound.db", operator: "gt", threshold: 60, severity: "DANGER" },
    ] }] };
  const pixels = { width: 4, height: 1, values: [24, 25, 80, 90], sourceIndices: [1, 1, 1, 1], sources: [{ measuredAt }] };
  const sample = sampleRegionTemperature(point, { cameraId: "cam", temperature: { pixels } });
  const controller = { temperatureForObservation: () => sample };
  assert.equal(sampleRegionTemperature(point, null, controller), sample);
  const readings = regionReadings(point, sample, [], {}, [], "model", now);
  const candidates = (time) => roiAlarmCandidates(point, observationReadings(point, [], readings, time));
  const first = reconcileRoiAlarms(null, candidates(now), []);
  assert.equal(first.alarms.length, 1);
  assert.equal(first.alarms[0].name, point.name);
  assert.equal(alarmTitle(first.alarms[0]), `${point.name} 임계치 초과`);
  assert.equal(first.alarms[0].message, "최고 온도 25.0°C · 기준 ≥ 20.0°C (+5.0°C)");
  assert.equal(candidates(now + 61000).length, 0);
  readings.push({ equipmentId: "eq", roiId: "p", measurementId: "m", revision: 2, quality: "GOOD",
    metric: "ultrasound.db", value: 65, measuredAt });
  const both = reconcileRoiAlarms(first.events, candidates(now), []);
  const server = summarizeEnclosure("eq", [], [], [{ id: "a", roiId: "p", metric: "temperature.max",
    measurementId: "m", severity: "WARNING", state: "OPEN", occurredAt: measuredAt }], [point]).alarms;
  const merged = reconcileRoiAlarms(both.events, candidates(now), server);
  assert.equal(merged.alarms.length, 2);
  assert.equal(merged.alarms[0].serverId, "a");
  assert.equal(serverAlarmId(merged.alarms[0]), null);
  assert.match(merged.alarms[1].message, /초음파.*\+5.0dB/);
  assert.equal(hasNewAlarm(pendingAlarms(both.alarms).levels, pendingAlarms(merged.alarms).levels), false);
  assert.equal(reconcileRoiAlarms(merged.events, candidates(now), []).alarms.length, 1);
});

test("일반 ROI는 온도·초음파 판독을 구분하고 임계치를 넘어도 서버 알림을 대신 만들지 않는다", () => {
  const point = { id: "p", equipmentId: "eq", revision: 2, measurements: [{ id: "m", metric: "GENERAL",
    rules: [{ metric: "TEMPERATURE", statistic: "max", operator: "gte", threshold: 20, severity: "WARNING" }] }] };
  const reading = { roiId: "p", measurementId: "m", revision: 2, metric: "TEMPERATURE", quality: "GOOD",
    measuredAt: new Date().toISOString(), temperatureScope: "ROI", temperatureSummary: { max: 25, average: 24.5, min: 23.8 } };
  const snapshot = { slots: [], readings: [reading, { ...reading, revision: 1 }, { ...reading, metric: "vision.ledState" }] };
  const rows = normalizeEnclosureRoiMeasurements("eq", [snapshot], [point]);
  assert.equal(rows.length, 1);
  assert.equal(observationStatus(observationReadings(point, [], rows, Date.now())).level, "WARNING");
  assert.deepEqual(summarizeEnclosure("eq", [snapshot], []).alarms, []);
  snapshot.readings.push({ ...reading, metric: "ultrasound.db", value: 42 });
  assert.deepEqual(normalizeEnclosureRoiMeasurements("eq", [snapshot], [point]).map((item) => item.metric), ["TEMPERATURE", "ultrasound.db"]);
});

test("센서 전체 레벨로는 경고하지 않고 ROI 초음파 판독을 기준으로 서버 알림과 병합한다", () => {
  const now = Date.now(), measuredAt = new Date(now).toISOString();
  const rule = { metric: "ultrasound.db", operator: "gte", threshold: 20, severity: "WARNING", unit: "dB" };
  const point = { id: "p", name: "좌측 상단", equipmentId: "eq", revision: 2,
    measurements: [{ id: "m", metric: "GENERAL", rules: [rule] }] };
  const sensor = { dataSource: "SERVER", sensorId: "7", metric: "ultrasound.db", value: 50, unit: "dB", measuredAt, quality: "GOOD" };
  const reading = { ...sensor, roiId: "p", measurementId: "m", revision: 2, value: 23 };
  const candidates = (row) => roiAlarmCandidates(point, observationReadings(point, [],
    normalizeEnclosureRoiMeasurements("eq", [{ readings: [row] }], [point]), now));
  assert.deepEqual(candidates(sensor), []);
  assert.deepEqual(candidates({ ...reading, unit: "dBFS", value: -65 }), []);
  assert.deepEqual(candidates({ ...reading, quality: "HELD" }), []);
  const local = candidates(reading);
  assert.equal(local.length, 1);
  assert.match(local[0].message, /초음파.*\+3.0dB/);
  const remote = summarizeEnclosure("eq", [{ slots: [], readings: [{ ...reading, alarmId: "17",
    configuredLevel: "WARNING", triggeredRules: [{ ...rule, value: 23 }] }] }], [], [], [point]).alarms;
  const merged = reconcileRoiAlarms(null, local, remote);
  assert.equal(merged.alarms.length, 1);
  assert.equal(serverAlarmId(merged.alarms[0]), "17");
});

test("서버 판독의 alarmId로 온도 경고를 연결하고 뷰어·snapshot·목록 중복은 한 건으로 표시한다", () => {
  const measuredAt = new Date().toISOString();
  const rule = { metric: "TEMPERATURE", statistic: "max", operator: "gte", threshold: 15, severity: "WARNING" };
  const point = { id: "p", name: "온도 판정 테스트", equipmentId: "eq", revision: 1,
    measurements: [{ id: "m", metric: "GENERAL", rules: [rule] }] };
  const row = { dataSource: "SERVER", alarmId: "4", serverRoiId: "7", roiId: "p", measurementId: "m", revision: 1,
    metric: "TEMPERATURE", measuredAt, quality: "GOOD", status: "ACCEPTED", value: 20.71, unit: "°C",
    temperatureScope: "ROI", temperatureSummary: { max: 20.91, average: 20.71, min: 20 },
    configuredLevel: "WARNING", triggeredRules: [{ ...rule, value: 20.91 }] };
  const listed = { alarm_id: 4, roi_id: 7, severity: "WARNING", state: "OPEN", occurredAt: measuredAt, message: "LOCAL_ROI / WARNING" };
  const summarize = (reading, alarms = [], list = []) => summarizeEnclosure("eq",
    [{ slots: [], observations: [reading], alarms }], [], list, [point]).alarms;
  assert.equal(summarize(row).length, 1);
  for (const changes of [{ alarmId: null }, { dataSource: "SIMULATION" }, { status: "HELD" }, { revision: 2 }]) {
    assert.deepEqual(summarize({ ...row, ...changes }), []);
  }
  const local = roiAlarmCandidates(point, observationReadings(point, [], [{ ...row, alarmId: null, equipmentId: "eq" }], Date.now()));
  const first = reconcileRoiAlarms(null, local, []);
  assert.equal(first.alarms.length, 1);
  const merged = reconcileRoiAlarms(first.events, local, summarize(row, [listed], [listed]));
  assert.equal(merged.alarms.length, 1);
  const [event] = merged.alarms;
  assert.equal(event.id, first.alarms[0].id);
  assert.equal(event.dataSource, "SERVER");
  assert.equal(serverAlarmId(event), "4");
  assert.equal(event.name, point.name);
  assert.equal(alarmTitle({ ...event, name: "고압차단기반 · 온도 판정 테스트" }), "온도 판정 테스트 임계치 초과");
  assert.equal(event.detail, "최고 온도 20.91°C · 기준 ≥ 15.0°C (+5.91°C)");
  assert.equal(summarize(row, [listed], [{ ...listed, state: "ACKED" }])[0].acknowledgedAt, true);
  assert.deepEqual(summarize(row, [listed], [{ ...listed, state: "CLEARED" }]), []);
});

test("관심영역 제목은 하한·경계값·상태 판정과 일반 설비 경고를 구분한다", () => {
  const alarm = { roiId: "roi-1", name: "관심영역 1", operator: "lte", threshold: 10 };
  assert.equal(alarmTitle({ ...alarm, value: 8 }), "관심영역 1 임계치 미만");
  assert.equal(alarmTitle({ ...alarm, value: 10 }), "관심영역 1 임계치 도달");
  assert.equal(alarmTitle({ ...alarm, metric: "vision.ledState" }), "관심영역 1 LED 상태 경고");
  assert.equal(alarmTitle({ name: "설비 통신 경고" }), "설비 통신 경고");
});

test("설비 알림은 판독값과 독립적으로 표시하고 함체 중복·확인·해제를 반영한다", () => {
  const points = [{ id: "led", equipmentId: "eq", serverRoiId: "32", name: "표시등" }];
  const open = { alarmId: "9", serverRoiId: "32", severity: "WARNING", occurredAt: new Date().toISOString() };
  const listed = (alarms, snapshots = []) => summarizeEnclosure("eq", snapshots, [], alarms, points).alarms;
  const [alarm] = listed([open, { ...open, equipmentId: "other", alarmId: "10" }]);
  assert.equal(alarm.roiId, "led");
  assert.equal(alarm.serverId, "9");
  assert.equal(serverAlarmId(alarm), "9");
  assert.equal(pendingAlarms([alarm]).severity, "WARNING");
  const snapshot = { slots: [], alarms: [{ alarm_id: 9, state: "OPEN", severity: "WARNING" }] };
  const ack = listed([{ ...open, acknowledgedAt: open.occurredAt }], [snapshot]);
  assert.equal(ack.length, 1);
  assert.equal(pendingAlarms(ack).severity, undefined);
  assert.deepEqual(listed([{ ...open, state: "CLEARED" }], [snapshot]), []);
});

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
