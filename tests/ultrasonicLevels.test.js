import assert from "node:assert/strict";
import test from "node:test";
import { observationReadings } from "../src/features/digitalTwin/editor/model/observationReadings.js";
import { roiAlarmCandidates } from "../src/features/digitalTwin/editor/model/roiAlarms.js";
import { normalizeUltrasonicArray } from "../src/features/digitalTwin/editor/model/ultrasonicArray.js";
import { setUltrasoundUnit, spatialUltrasound, ultrasoundLevel, ultrasoundUnit } from "../src/features/digitalTwin/editor/model/ultrasonicLevels.js";
import { enclosureAlarms } from "../src/features/portal/projects/projectViewerLiveApi.js";

const now = Date.now();
const sensors = [{ equipmentIds: ["eq"], serverSensorId: "7",
  ultrasonicArray: normalizeUltrasonicArray({ dbOffset: 120, calibratedSensorId: "7" }) }];
const metric = "ultrasound.db";
const rule = { metric, threshold: 40, operator: "gte", severity: "WARNING" };
const item = { id: "m", metric: "GENERAL", rules: [rule] };
const point = { id: "p", equipmentId: "eq", name: "영역 1", revision: 2, measurements: [item] };
const sample = { equipmentId: "eq", roiId: "p", revision: 2, measurementId: "m", metric,
  sensorId: "7", value: -75, unit: "dBFS", measuredAt: new Date(now).toISOString(), quality: "GOOD",
  spectrum: { levelUnit: "dBFS", bins: [[15000, -80]] } };

test("센서 보정값으로 검출값, FFT, 임계치 판정과 서버·뷰어 경고를 같은 dB 척도로 환산한다", () => {
  const rows = observationReadings(point, sensors, [sample], now);
  const row = rows[0];
  assert.equal(row.value, 45);
  assert.equal(row.unit, "dB");
  assert.equal(row.spectrumShift, 120);
  assert.equal(row.state.level, "WARNING");
  const [local] = roiAlarmCandidates(point, rows);
  assert.equal(local.message, "초음파 45.0dB · 기준 ≥ 40.0dB (+5.0dB)");
  const [alarm] = enclosureAlarms("eq", [], [], [point], [{ ...sample, alarmId: "5", dataSource: "SERVER", triggeredRules: [rule] }], sensors);
  assert.equal(alarm.detail, local.message);
  assert.equal(sample.value, -75);
});

test("dBFS 선택 시 dB 입력을 역환산하고 열화상 규칙을 그대로 보존한다", () => {
  const thermal = { metric: "TEMPERATURE", threshold: 20, statistic: "max" };
  const changed = { ...item, ...setUltrasoundUnit({ ...item, rules: [rule, thermal] }, "dBFS", 120) };
  assert.equal(changed.rules[0].threshold, -80);
  assert.equal(changed.rules[1], thermal);
  assert.equal(ultrasoundUnit(JSON.parse(JSON.stringify(changed))), "dBFS");
  const [row] = observationReadings({ ...point, measurements: [changed] }, sensors,
    [{ ...sample, value: 45, unit: "dB", spectrum: { levelUnit: "dB" } }], now);
  assert.equal(row.unit, "dBFS");
  assert.equal(row.value, -75);
  assert.equal(row.spectrumShift, -120);
  assert.equal(row.state.level, "WARNING");
  assert.equal(setUltrasoundUnit(changed, "dB", 120).rules[0].threshold, 40);
});

test("환산 불가 시 원 단위·값과 FFT를 유지하고 단위가 다른 규칙만 보류한다", () => {
  const rows = observationReadings(point, [], [sample], now);
  assert.equal(rows[0].unit, "dBFS");
  assert.equal(rows[0].value, -75);
  assert.equal(rows[0].spectrumShift, 0);
  assert.equal(rows[0].state.level, "EMPTY");
  assert.deepEqual(roiAlarmCandidates(point, rows), []);
  const same = { ...item, rules: [{ ...rule, threshold: -80, unit: "dBFS" }] };
  const other = { ...point, measurements: [same] };
  assert.equal(observationReadings(other, [], [sample], now)[0].state.level, "WARNING");
  const [reverse] = observationReadings(other, [], [{ ...sample, value: 45, unit: "dB" }], now);
  assert.equal(reverse.unit, "dB");
  assert.equal(reverse.value, 45);
  assert.equal(reverse.state.level, "EMPTY");
  assert.equal(setUltrasoundUnit(item, "dBFS").rules[0].threshold, "");
  assert.equal(ultrasoundLevel({ ...sample, sensorId: "8" }, "dB", sensors).unit, "dBFS");
  assert.equal(ultrasoundLevel({ ...sample, db_offset: 110 }, "dB", sensors).value, 35);
});

test("공간 평균은 센서별 환산 후 계산하고 환산할 수 없는 서로 다른 단위를 섞지 않는다", () => {
  const a = { db: -75, unit: "dBFS", sensorId: "7" };
  const b = { db: 45, unit: "dB" };
  assert.equal(spatialUltrasound([a, b], "dB", sensors).value, 45);
  assert.equal(spatialUltrasound([a, b], "dB", []).value, null);
  assert.equal(spatialUltrasound([a], "dB", []).unit, "dBFS");
});
