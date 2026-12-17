import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { setImmediate } from "node:timers/promises";
import { fetchProjectionFrames, sensorFramePollMs, nextSensorFrameDelay } from "../src/features/digitalTwin/editor/model/sensorFramePolling.js";
import { observationReadings } from "../src/features/digitalTwin/editor/model/observationReadings.js";
import { connectionFor } from "../src/features/digitalTwin/editor/model/sensorConnections.js";

const now = Date.parse("2026-12-01T00:00:00Z");
const point = { id: "point", equipmentId: "equipment", revision: 4, measurements: [{
  id: "gauge", metric: "vision.gaugeValue", sensorId: "binding", unit: "bar",
  analysisConfig: { scale: { startAngleDeg: 225, endAngleDeg: -45, startValue: 0, endValue: 100 } },
}] };
const sensor = { id: "binding", serverSensorId: "server-sensor" };
const reading = { roiId: "point", equipmentId: "equipment", revision: 4, measurementId: "gauge", sensorId: "server-sensor",
  measuredAt: new Date(now).toISOString(), quality: "GOOD" };
const row = (data) => observationReadings(point, [sensor], data ? [{ ...reading, ...data }] : [], now)[0];

test("게이지 명시 null·빈 결과에 숫자나 바늘을 생성하지 않고 사유를 보존한다", () => {
  assert.equal(row().value, null);
  assert.equal(row().needleAngleDeg, null);
  const held = row({ value: null, needleAngleDeg: 90, reason: "OUTSIDE_CALIBRATED_SCALE" });
  assert.equal(held.value, null);
  assert.equal(held.needleAngleDeg, null);
  assert.equal(held.displayValue, "판독 보류");
  assert.equal(held.reason, "OUTSIDE_CALIBRATED_SCALE");
  assert.equal(row({ value: "" }).value, null);
});

test("서버 값 0·비선형 값과 상태 null은 유지하고 legacy 각도 전용 응답만 환산한다", () => {
  assert.equal(row({ value: 0 }).value, 0);
  assert.equal(row({ value: 73 }).needleAngleDeg, null);
  assert.equal(row({ needleAngleDeg: 90 }).value, 50);
  const result = row({ value: 73, needleAngleDeg: 90, state: null, method: "MULTIPOINT", config_version: 8 });
  assert.equal(result.value, 73);
  assert.equal(result.state.label, "상태 미설정");
  assert.equal(result.method, "MULTIPOINT");
  assert.equal(result.configVersion, 8);
  assert.equal(result.measuredAt, reading.measuredAt);
});

test("실패·오래된·다른 센서 결과를 현재 정상 게이지로 표시하지 않는다", () => {
  const failed = row({ value: 90, quality: "ERROR", reason: "SOURCE_FRAME_CHANGED" });
  assert.equal(failed.resultStatus, "FAILED");
  assert.equal(failed.value, null);
  assert.equal(failed.reason, "SOURCE_FRAME_CHANGED");
  assert.equal(row({ value: 90, measuredAt: new Date(now - 16000).toISOString() }).resultStatus, "STALE");
  assert.equal(row({ value: 90, is_current: false }).value, null);
  assert.equal(row({ value: 90, sensorId: "other" }).resultStatus, "WAITING");
  assert.equal(row({ value: 90, revision: 3 }).value, null);
});

test("영상 polling 설정은 2~60초이며 잘못된 값은 기본 2초다", () => {
  for (const value of [undefined, "", "bad", -1, 1999, Infinity, 60001]) assert.equal(sensorFramePollMs(value), 2000);
  assert.equal(sensorFramePollMs("5000"), 5000);
  assert.equal(sensorFramePollMs(60000), 60000);
  assert.equal(nextSensorFrameDelay(2000, 300), 1700);
  assert.equal(nextSensorFrameDelay(2000, 2500), 0);
});

test("영상 조회가 끝난 뒤에만 다음 요청을 예약하고 취소 후 늦은 응답을 버린다", async () => {
  const source = readFileSync(new URL("../src/features/digitalTwin/editor/store/useSensorProjectionFrames.js", import.meta.url), "utf8")
    .replace(/^import .*;\r?\n/gm, "").replace("export default function", "function").replaceAll("import.meta.env", "testEnv");
  let time = 0, calls = 0, cleanup, resolve, state;
  const timers = new Map();
  const hook = runInNewContext(`${source}\nuseSensorProjectionFrames`, {
    connectionFor, useMemo: (calculate) => calculate(),
    testEnv: {}, performance: { now: () => time }, AbortController, sensorFramePollMs, nextSensorFrameDelay, fetchProjectionFrames,
    loadThermalSample: () => assert.fail("A live vision frame must not load a thermal sample"),
    reportCommunicationError: (error) => assert.fail(error.message),
    useState: () => [{ key: "", frames: [] }, (next) => { state = next; }],
    useEffect: (effect) => { cleanup = effect(); },
    monitoringApiBase: "/api/fe/v1", activeVisionSample: () => null, activeThermalSample: () => null,
    getSensorFrame: (id) => { assert.equal(id, "sensor"); calls++; return new Promise((done) => { resolve = done; }); },
    setTimeout: (callback, delay) => { timers.set(1, { callback, delay }); return 1; },
    clearTimeout: (id) => timers.delete(id),
  });
  hook([{ id: "binding", serverSensorId: "ultrasound", capabilityConnections: { VISION: { serverSensorId: "sensor" } },
    textureProjection: { enabled: true, kind: "VISION" } }]);
  assert.equal(calls, 1);
  assert.equal(timers.size, 0);
  time = 300;
  resolve({ measuredAt: reading.measuredAt, quality: "GOOD", url: "/frame-1" });
  await setImmediate();
  assert.equal(timers.get(1).delay, 1700);
  assert.equal(state.frames[0].measuredAt, reading.measuredAt);
  const next = timers.get(1).callback;
  timers.clear(); time = 2000; void next();
  assert.equal(calls, 2);
  cleanup();
  resolve({ measuredAt: reading.measuredAt, url: "/frame-2" });
  await setImmediate();
  assert.equal(timers.size, 0);
  assert.equal(state.frames[0].url, "/frame-1");
});
