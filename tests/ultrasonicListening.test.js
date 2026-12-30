import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { listenStreamUrl, pcmBuffer, startListening } from "../src/features/digitalTwin/editor/api/ultrasonicListening.js";
import { ultrasonicHotspots, ultrasonicSources } from "../src/features/portal/projects/ultrasonicSources.js";
import { listeningSensorIds, ultrasonicSensorIdsAtPosition, ultrasonicSensorsAtPosition } from "../src/features/digitalTwin/editor/model/ultrasonicListeningTarget.js";
import { validateTelemetry } from "../src/features/digitalTwin/editor/model/monitoringContract.js";

const source = { uid: "trial", sensorId: "6", slotId: "9" };
const pcm = { encoding: "PCM_S16LE", sample_rate_hz: 16000, channels: 1 };

test("3D 지점과 ROI 청취는 같은 공간의 실센서만 합성하고 시험 센서는 목록에 유지한다", () => {
  const equipment = { id: "cab", enclosure: { enabled: true, width: 1, height: 2, depth: 1, thickness: .02 } };
  const make = (id) => ({ id, equipmentIds: ["cab"], capabilities: ["ULTRASONIC"], mountMode: "EQUIPMENT",
    serverSensorId: id, position: { x: 0, y: 1, z: .38 }, rotation: { x: 0, y: 0, z: 0 } });
  const sample = { ...make("test"), capabilityConnections: { ULTRASONIC: {
    serverSensorId: "6", serialNumber: "SYNTHETIC-ULTRASONIC-CM5-TRIAL-60S" } } };
  const demo = { ...make("demo"), dataSource: "DEMO" };
  const mixed = [sample, make("7"), make("8"), make("7"), demo, { ...make("9"), equipmentIds: ["other"] }];
  const position = [0, 1, .38];
  const placements = ultrasonicSensorsAtPosition(mixed, equipment, "cab", position);
  assert.equal(placements.find(s => s.serverSensorId === "6").synthetic, true);
  assert.deepEqual(listeningSensorIds(placements), ["7", "8"]);
  assert.deepEqual(ultrasonicSensorIdsAtPosition(mixed, equipment, "cab", position), ["7", "8"]);
  assert.deepEqual(ultrasonicSensorIdsAtPosition([sample, demo], equipment, "cab", position), []);
});

test("실측 FFT와 스캔 각도는 위치가 아니며 해당 설비의 명시적인 음원 좌표만 전달한다", () => {
  const fft = { sensor_id: "7", level_db: -79.1, angle: 0, angleMeaning: "SCAN_OR_CONFIGURED_DIRECTION_NOT_SOURCE_DOA",
    waveformUnavailableReason: "DEVICE_REPORTS_FFT_NOT_TIME_DOMAIN_PCM" };
  const snapshot = { equipmentId: "A", observations: [fft] };
  assert.deepEqual(ultrasonicHotspots("A", snapshot), []);
  const point = { equipmentId: "A", sensorId: "7", position: [.71, 1.7, -.63], representation: "ACTUAL", modelVersion: "v1" };
  snapshot.hotspots = [point, { ...point, synthetic: true }, { ...point, equipmentId: "B" }, { ...point, position: [0, null, 0] }];
  assert.deepEqual(ultrasonicHotspots("A", snapshot), [point]);
  assert.deepEqual(ultrasonicHotspots("B", snapshot), []);
});
function fixture() {
  const events = [], removed = [], started = [], sockets = [];
  const context = {
    currentTime: 1, resume: async () => {}, close: async () => {},
    createGain: () => ({ gain: {}, connect() {} }),
    createBuffer: (count, length, rate) => {
      const channels = Array.from({ length: count }, () => new Float32Array(length));
      return { getChannelData: (index) => channels[index], duration: length / rate };
    },
    createBufferSource: () => ({ connect() {}, start: (time) => started.push(time) }),
  };
  let counter = 0;
  const play = (overrides = {}) => startListening(source, (status, error) => events.push([status, error]), {
    context, create: async () => ({ session_id: String(++counter), pcm }),
    connect: () => {
      const socket = { close() { this.closed = true; } };
      sockets.push(socket);
      return socket;
    },
    remove: async (id) => removed.push(id), ...overrides,
  });
  return { context, events, removed, started, sockets, play };
}

test("함체와 실제 센서 슬롯을 대조하고 합성 음원 및 0 dB를 구분한다", () => {
  const sensor = { name: "복합", equipmentIds: ["A"], capabilities: ["VISION", "ULTRASONIC"], serverSensorId: "4",
    capabilityConnections: { ULTRASONIC: { serverSensorId: "6", serialNumber: "SYNTHETIC-ULTRASONIC-CM5-TRIAL-60S" } } };
  const snapshot = { slots: [{ sensor_id: 6, slot_id: 9, sensor_type: "ULTRASONIC", status: "ONLINE" }],
    observations: [6, 7].map((sensor_id) => ({ sensor_id, level_db: 0, time: "2026-12-21T01:02:03Z", quality: "GOOD" })) };
  assert.deepEqual(ultrasonicSources("B", "trial", [snapshot], [sensor]), []);
  assert.deepEqual(ultrasonicSources("A", null, [snapshot], [sensor]), []);
  const [item] = ultrasonicSources("A", "trial", [snapshot], [sensor]);
  assert.equal(item.slotId, "9");
  assert.equal(item.synthetic, true);
  assert.equal(item.readings.length, 1);
  assert.equal(item.readings[0].value, 0);
  assert.equal(item.readings[0].roiId, undefined);
});

test("센서 FFT는 측정 시각과 단위, 파형 미제공 사유를 보존하고 위치를 추정하지 않는다", () => {
  const bindings = ["6", "7"].map((id) => ({ name: id, equipmentIds: ["A"], capabilities: ["ULTRASONIC"], serverSensorId: id }));
  const slots = [6, 7].map((sensor_id) => ({ sensor_id, slot_id: sensor_id + 10, sensor_type: "ULTRASONIC" }));
  const reading = { sensorId: "6", slotId: "16", metric: "ultrasound.db", value: -23.4, unit: "dBFS",
    waveformUnavailableReason: "FFT_ONLY", measuredAt: "2026-12-29T01:00:00Z", spectrum: { bins: [[20000, -24], [21000, -23]] } };
  const [first, second] = ultrasonicSources("A", "test", [{ slots, readings: [
    { ...reading, measuredAt: "2026-12-29T00:59:00Z" }, reading, { ...reading, sensorId: "7", slotId: "17", value: null },
  ] }], bindings);
  const latest = first.readings[0];
  assert.equal(latest.unit, "dBFS");
  assert.equal(latest.waveformUnavailableReason, "FFT_ONLY");
  assert.equal(latest.measuredAt, reading.measuredAt);
  assert.deepEqual(latest.spectrum, reading.spectrum);
  assert.equal(latest.position, undefined);
  assert.equal(latest.roiId, undefined);
  assert.equal(first.hotspots, undefined);
  assert.equal(second.readings.length, 1);
  assert.equal(second.readings[0].value, null);
  const located = { position: [0, 0, 0], db: 42 };
  const telemetry = validateTelemetry({ equipmentId: "A", hotspots: [latest, { position: [0, null, 0] }, located] }, "A");
  assert.deepEqual(telemetry.hotspots, [located]);
});

test("명시된 PCM 형식만 변환하며 외부 서버 연결과 잘못된 샘플을 차단한다", () => {
  const { context } = fixture();
  const bytes = Uint8Array.from([0, 128, 0, 64, 0, 0, 0, 192]).buffer;
  const stereo = pcmBuffer(context, bytes, { ...pcm, channels: 2 });
  assert.deepEqual([...stereo.getChannelData(0)], [-1, 0]);
  assert.deepEqual([...stereo.getChannelData(1)], [.5, -.5]);
  assert.throws(() => pcmBuffer(context, bytes, {}));
  assert.throws(() => pcmBuffer(context, new ArrayBuffer(3), pcm));
  const base = "https://example.com/api/v1";
  assert.equal(listenStreamUrl({ ws_url: "/audio/1" }, base), "wss://example.com/audio/1");
  assert.throws(() => listenStreamUrl({ ws_url: "wss://other.invalid" }, base));
});

test("시작·연속 재생·중복 중지·재시작·소켓 종료 시 세션별로 한 번 정리한다", async () => {
  const f = fixture(), first = f.play();
  await setImmediate();
  for (let i = 0; i < 2; i++) f.sockets[0].onmessage({ data: new ArrayBuffer(3200) });
  assert.equal(f.events[0][0], "playing");
  assert.ok(Math.abs(f.started[1] - f.started[0] - .1) < 1e-6);
  await Promise.all([first.stop(), first.stop()]);
  assert.equal(f.sockets[0].closed, true);
  f.play();
  await setImmediate();
  await f.sockets[1].onclose({ wasClean: true });
  assert.deepEqual(f.removed, ["1", "2"]);
});

test("누락 통지 전후의 헤더 없는 PCM을 같은 세션에서 첫 샘플부터 재생하고 즉시 중지한다", async () => {
  const f = fixture(), frames = [];
  let silent = false;
  f.context.createGain = () => ({ connect() {}, disconnect() { silent = true; } });
  f.context.createBufferSource = () => ({ connect() {}, start() { frames.push([...this.buffer.getChannelData(0)]); } });
  const player = f.play();
  await setImmediate();
  const socket = f.sockets[0];
  socket.onopen();
  const data = new Uint8Array([0, 128, 0, 64]).buffer;
  socket.onmessage({ data });
  socket.onmessage({ data: JSON.stringify({ type: "discontinuity" }) });
  socket.onmessage({ data });
  assert.deepEqual(f.events.map(([status]) => status), ["playing", "discontinuity"]);
  assert.deepEqual(frames, [[-1, .5], [-1, .5]]);
  const stopping = player.stop();
  assert.ok(silent && socket.closed);
  socket.onmessage({ data });
  await stopping;
  assert.equal(frames.length, 2);
  assert.deepEqual(f.removed, ["1"]);
});

test("세션 생성 중 취소해도 늦게 반환된 세션을 닫고 재생하지 않는다", async () => {
  const f = fixture();
  let finish;
  const player = f.play({ create: () => new Promise((resolve) => { finish = resolve; }) });
  await setImmediate();
  const stopping = player.stop();
  finish({ session_id: "late" });
  await stopping;
  assert.deepEqual(f.removed, ["late"]);
  assert.equal(f.sockets.length, 0);
});

test("중지 직후의 장치 점유만 재시도하고 연결 취소 시 추가 요청을 보내지 않는다", async () => {
  const busy = Object.assign(new Error("Physical audio lease is in use"), { status: 409 });
  const f = fixture();
  let attempts = 0;
  const play = () => f.play({ create: async () => {
    if (++attempts === 1) throw busy;
    return { session_id: "restarted", pcm };
  } });
  const first = play();
  await setImmediate();
  await first.stop();
  assert.equal(attempts, 1);
  attempts = 0;
  const next = play();
  await new Promise((resolve) => setTimeout(resolve, 480));
  assert.equal(attempts, 2);
  assert.equal(f.sockets.length, 1);
  await next.stop();
  assert.deepEqual(f.removed, ["restarted"]);
});

test("다른 센서의 청취 세션은 재생 전에 정리한다", async () => {
  const f = fixture();
  f.play({ create: async () => ({ session_id: "unexpected", sensor_id: 7, slot_id: 9 }) });
  await setImmediate();
  assert.deepEqual(f.removed, ["unexpected"]);
  assert.equal(f.sockets.length, 0);
  assert.match(f.events.at(-1)[1].message, /일치하지 않습니다/);
});

test("503 응답에서는 음원이나 세션을 만들지 않으며 요청 ID를 유지한다", async () => {
  const f = fixture();
  f.play({ create: async () => { throw Object.assign(new Error("Not ready"), { status: 503, requestId: "r" }); } });
  await setImmediate();
  assert.equal(f.events.at(-1)[0], "idle");
  assert.equal(f.events.at(-1)[1].requestId, "r");
  assert.deepEqual(f.removed, []);
  assert.equal(f.sockets.length, 0);
});
