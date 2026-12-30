import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";
import { normalizeSensorLookup, sensorLookupChanges, sensorLookupPath, sensorSerialChanges, sensorLookupErrorMessage, visionTestSensorId } from "../src/features/digitalTwin/editor/model/sensorLookup.js";

const sensor = { id: "server-1", serialNumber: "CAM-001", equipmentId: "equipment-1" };
test("서버 영상은 요청 왕복 시간과 서버 시각을 반영하되 촬영 시각과 유효시간 경계를 유지한다", async () => {
  const { isFreshFrame, syncFrameClock } = await import("../src/features/digitalTwin/editor/model/sensorFrameClock.js");
  const now = Date.parse("2026-12-21T01:22:13.000Z");
  const frame = Object.freeze({ measuredAt: new Date(now + 6000).toISOString(), quality: "GOOD", dataSource: "SERVER" });
  assert.equal(isFreshFrame(frame, now), false);
  syncFrameClock(null, now, now + 100, new Date(now + 6000).toUTCString());
  assert.equal(isFreshFrame(frame, now), true);
  syncFrameClock(frame.measuredAt, now - 100, now + 100);
  assert.equal(isFreshFrame(frame, now), true);
  assert.equal(isFreshFrame(frame, now + 15000), true);
  assert.equal(isFreshFrame(frame, now + 15001), false);
  assert.equal(isFreshFrame(frame, now - 5000), true);
  assert.equal(isFreshFrame(frame, now - 5001), false);
  assert.equal(isFreshFrame({ ...frame, staleAfterMs: 3000 }, now + 3001), false);
  assert.equal(isFreshFrame({ ...frame, quality: "BAD" }, now), false);
  assert.equal(isFreshFrame({ ...frame, dataSource: "SIMULATION" }, now), false);
  syncFrameClock("invalid", now, now + 50, new Date(now).toUTCString());
  syncFrameClock(new Date(now).toISOString(), now, now + 5000);
  assert.equal(isFreshFrame(frame, now), true);
  const ahead = now + 30000;
  syncFrameClock(frame.measuredAt, ahead, ahead);
  assert.equal(isFreshFrame(frame, ahead), true);
  assert.equal(isFreshFrame(frame, ahead + 15001), false);
});

test("영상 응답의 Date가 노출되지 않아도 같은 서버의 함체 시각으로 기존 프레임을 재판정한다", async () => {
  const server = await createServer({ configFile: false, envDir: false, optimizeDeps: { noDiscovery: true, entries: [] },
    server: { middlewareMode: true, hmr: false, watch: null }, define: {
      "import.meta.env.VITE_MONITORING_API_BASE": JSON.stringify("https://sensor.invalid/api/fe/v1"),
      "import.meta.env.VITE_PROJECT_API_BASE": JSON.stringify("https://sensor.invalid/api/v1"),
    } });
  const originalFetch = globalThis.fetch;
  try {
    const { getSensorFrame } = await server.ssrLoadModule("/src/features/digitalTwin/editor/api/monitoringClient.js");
    const { loadEnclosureSnapshot } = await server.ssrLoadModule("/src/features/portal/projects/projectViewerLiveApi.js");
    const { sensorProjectionFrame } = await server.ssrLoadModule("/src/features/digitalTwin/editor/model/sensorProjection.js");
    const { isFreshMeasurement } = await server.ssrLoadModule("/src/features/digitalTwin/editor/model/monitoringContract.js");
    const now = Date.now(), measuredAt = new Date(now + 9000).toISOString();
    globalThis.fetch = async (url) => url.includes("/snapshot?")
      ? Response.json({ data: { projectId: "server-uuid", enclosure: { uid: "cabinet" }, slots: [], observations: [], alarms: [], server_time: measuredAt } })
      : Response.json({ sensorId: "4", kind: "VISION", measuredAt, url: "/api/fe/v1/sensors/4/frames/image.jpg" });
    const camera = { serverSensorId: "4", textureProjection: { kind: "VISION", enabled: true } };
    const frame = { ...await getSensorFrame("4", undefined, "VISION"), quality: "GOOD" };
    assert.equal(sensorProjectionFrame(camera, [frame], now), null);
    await assert.rejects(loadEnclosureSnapshot("cabinet", "VISION", "project-1", "equipment-1", undefined, "other-uuid"), /스냅샷/);
    await loadEnclosureSnapshot("cabinet", "VISION", "project-1", "equipment-1", undefined, "server-uuid");
    assert.equal(sensorProjectionFrame(camera, [frame], now), frame);
    assert.equal(frame.measuredAt, measuredAt);
    assert.equal(isFreshMeasurement(frame, now), false);
    assert.equal(sensorProjectionFrame(camera, [frame], now + 17000), null);
  } finally { globalThis.fetch = originalFetch; await server.close(); }
});

test("checkguard는 비전 카메라에서만 4번 테스트 영상을 조회한다", async () => {
  const camera = { serialNumber: "checkguard", capabilities: ["VISION"] };
  const id = visionTestSensorId(camera);
  assert.equal(id, "4");
  for (const kind of ["THERMAL", "ULTRASONIC"])
    assert.equal(visionTestSensorId({ ...camera, capabilities: [kind] }), null);
  for (const serialNumber of ["CAM-001", "testcase", "CheckGuard"])
    assert.equal(visionTestSensorId({ ...camera, serialNumber }), null);
  const base = "https://checklab.co.kr/api/fe/v1";
  const server = await createServer({ configFile: false, envDir: false, optimizeDeps: { noDiscovery: true, entries: [] }, server: { middlewareMode: true, hmr: false }, define: { "import.meta.env.VITE_MONITORING_API_BASE": JSON.stringify(base) } });
  const originalFetch = globalThis.fetch;
  try {
    const { getSensorFrame } = await server.ssrLoadModule("/src/features/digitalTwin/editor/api/monitoringClient.js");
    const frame = { sensorId: "4", kind: "VISION", measuredAt: "2026-12-16T07:36:27.091054Z", url: "/api/fe/v1/sensors/4/frames/test.jpg" };
    globalThis.fetch = async (url, options) => {
      assert.equal(url, base + "/sensors/4/frame?kind=VISION");
      assert.equal(options.cache, "no-store");
      return Response.json(frame);
    };
    const result = await getSensorFrame(id, undefined, "VISION");
    assert.equal(result.url, base + "/sensors/4/frames/test.jpg");
    assert.equal(result.measuredAt, frame.measuredAt);
    frame.sensorId = "5";
    await assert.rejects(getSensorFrame(id, undefined, "VISION"), /센서 영상 응답/);
  } finally { globalThis.fetch = originalFetch; await server.close(); }
});
test("시리얼은 대소문자와 선행 0을 보존하며 쿼리를 안전하게 인코딩한다", () => {
  const path = sensorLookupPath(" 00a +/&? ", "설비 /1", "외부 +/1");
  const query = new URL(path, "https://test.invalid").searchParams;
  assert.equal(query.get("serialNumber"), "00a +/&?");
  assert.equal(query.get("equipmentId"), "설비 /1");
  assert.equal(query.get("projectId"), "외부 +/1");
  assert.throws(() => sensorLookupPath(" ", "equipment-1", "external"));
  assert.throws(() => sensorLookupPath("123", "", "external"));
  assert.throws(() => sensorLookupPath("123", "equipment-1", " "));
});
test("FE01 직접 응답과 data 응답에서 센서 존재와 설비 소속만 검증한다", () => {
  assert.deepEqual(normalizeSensorLookup({ sensor }, "CAM-001", "equipment-1"), sensor);
  assert.equal(normalizeSensorLookup({ data: { sensor: { ...sensor, id: 42 } } }, "CAM-001", "equipment-1").id, "42");
  for (const change of [{ id: null }, { serialNumber: "other" }, { equipmentId: "other" }, { equipmentId: undefined }, { equipmentId: "" }, { equipmentId: false }])
    assert.throws(() => normalizeSensorLookup({ sensor: { ...sensor, ...change } }, "CAM-001", "equipment-1"));
  assert.equal(normalizeSensorLookup({ sensor: { ...sensor, equipmentId: null } }, "CAM-001", "equipment-1").equipmentId, null);
  assert.throws(() => normalizeSensorLookup({ sensor: { id: "server-1", serialNumber: "CAM-001" } }, "CAM-001", "equipment-1"), /연결 여부/);
});
test("확인된 센서 ID만 적용하고 수동 기능·배치·화각·ROI 참조를 보존한다", () => {
  const local = { id: "local-binding", name: "수동 이름", capabilities: ["ULTRASONIC"], fieldOfView: 50, aspectRatio: 1,
    position: { x: 1, y: 2, z: 3 }, rotation: { x: 0, y: 1, z: 0 }, observationPointIds: ["roi"],
    calibration: { revision: 4 }, calibrationConfirmed: true };
  const applied = { ...local, ...sensorLookupChanges(sensor, local, "equipment-1") };
  assert.equal(applied.id, local.id);
  assert.equal(applied.name, local.name);
  assert.deepEqual(applied.position, local.position);
  assert.deepEqual(applied.rotation, local.rotation);
  assert.deepEqual(applied.observationPointIds, ["roi"]);
  assert.deepEqual(applied.capabilities, ["ULTRASONIC"]);
  assert.equal(applied.aspectRatio, 1);
  assert.equal(applied.fieldOfView, 50);
  assert.equal(applied.connectionStatus, undefined);
  assert.equal(applied.calibration, null);
  assert.equal(applied.calibrationConfirmed, false);
  assert.equal(applied.serverSensorId, sensor.id);
});
test("구형 상세 응답의 영상·측정값·사양을 에디터로 가져오지 않는다", () => {
  const result = normalizeSensorLookup({ sensor: { ...sensor, capabilities: ["VISION"], fieldOfView: 60, frameUrl: "https://test.invalid/live", connectionStatus: "ONLINE", latestValue: 90, resolution: { width: 1920, height: 1080 } } }, "CAM-001", "equipment-1");
  assert.deepEqual(result, sensor);
  const changes = sensorLookupChanges(result, {}, "equipment-1");
  for (const key of ["frameUrl", "frameMeasuredAt", "connectionStatus", "latestValue", "capabilities", "fieldOfView", "resolution"])
    assert.equal(Object.hasOwn(changes, key), false);
});
test("같은 센서를 다시 확인해도 기존 배치 보정 확인을 해제하지 않는다", () => {
  const local = { serverSensorId: sensor.id, serialNumber: sensor.serialNumber, calibrationConfirmed: true, calibration: { revision: 3 } };
  assert.deepEqual({ ...local, ...sensorLookupChanges(sensor, local, "equipment-1") }.calibration, local.calibration);
  assert.equal(sensorLookupChanges(sensor, local, "equipment-1").calibrationConfirmed, undefined);
});
test("시리얼 변경은 이전 서버 식별·영상·보정 정보를 해제한다", () => {
  const cleared = sensorSerialChanges("NEXT");
  assert.equal(cleared.serialNumber, "NEXT");
  assert.equal(cleared.serverSensorId, null);
  assert.equal(Object.hasOwn(cleared, "resolution"), false);
  assert.equal(Object.hasOwn(cleared, "intrinsics"), false);
  assert.equal(cleared.connectionStatus, "UNKNOWN");
  assert.deepEqual(cleared.reportedCapabilities, []);
  assert.equal(cleared.calibrationConfirmationFrame, null);
});
test("SDK 시리얼의 연결 정보와 비전 영상을 조회하고 프로젝트에는 식별 정보만 반영한다", async () => {
  const server = await createServer({ configFile: false, envDir: false, optimizeDeps: { noDiscovery: true, entries: [] }, server: { middlewareMode: true, hmr: false, ws: false }, define: { "import.meta.env.VITE_MONITORING_API_BASE": JSON.stringify("https://sensor.invalid/api/fe/v1") } });
  const originalFetch = globalThis.fetch;
  try {
    const { lookupSensor, getSensorFrame } = await server.ssrLoadModule("/src/features/digitalTwin/editor/api/monitoringClient.js");
    const serialNumber = "SDK:cm5-edge:cam-001";
    const details = { status: "ACTIVE", edgeNodeId: "5", slotId: "7" };
    const camera = { ...sensor, serialNumber, id: "29", capabilities: ["VISION"], ...details };
    const paths = [];
    globalThis.fetch = async (url) => {
      paths.push(url);
      return paths.length === 1 ? Response.json({ sensor: camera })
        : Response.json({ sensorId: "29", kind: "VISION", measuredAt: "2026-12-16T07:58:59Z",
          resolution: { width: 640, height: 480 }, url: "/api/fe/v1/sensors/29/frames/image.jpg" });
    };
    const responses = [];
    const record = (response) => responses.push(response);
    const identity = await lookupSensor(serialNumber, sensor.equipmentId, "external", undefined, record);
    assert.equal(responses[0].status, 200);
    assert.deepEqual(responses[0].body, { sensor: camera });
    assert.deepEqual(identity.details, details);
    const binding = sensorLookupChanges(identity, {}, sensor.equipmentId);
    assert.equal(binding.dataSource, "SERVER");
    assert.equal(binding.details, undefined);
    assert.equal(binding.frameUrl, undefined);
    const frame = await getSensorFrame(binding.serverSensorId, undefined, "VISION", record);
    assert.equal(responses[1].body.url, "/api/fe/v1/sensors/29/frames/image.jpg");
    assert.equal(responses[1].body.dataSource, undefined);
    assert.deepEqual(paths, [
      "https://sensor.invalid/api/fe/v1/sensors/by-serial?projectId=external&equipmentId=equipment-1&serialNumber=SDK%3Acm5-edge%3Acam-001",
      "https://sensor.invalid/api/fe/v1/sensors/29/frame?kind=VISION",
    ]);
    assert.equal(frame.url, "https://sensor.invalid/api/fe/v1/sensors/29/frames/image.jpg");
    assert.deepEqual(frame.resolution, { width: 640, height: 480 });
  } finally { globalThis.fetch = originalFetch; await server.close(); }
});
test("조회 요청은 캐시 없이 기존 FE01 경로를 사용하고 오류 진단 정보를 보존한다", async () => {
  const server = await createServer({ configFile: false, envDir: false, optimizeDeps: { noDiscovery: true, entries: [] }, server: { middlewareMode: true, hmr: false }, define: { "import.meta.env.VITE_MONITORING_API_BASE": JSON.stringify("https://sensor.invalid/api/fe/v1") } });
  const originalFetch = globalThis.fetch;
  try {
    const { lookupSensor } = await server.ssrLoadModule("/src/features/digitalTwin/editor/api/monitoringClient.js");
    const controller = new AbortController();
    globalThis.fetch = async (url, options) => {
      assert.equal(url, "https://sensor.invalid/api/fe/v1/sensors/by-serial?projectId=external&equipmentId=equipment-1&serialNumber=CAM-001");
      assert.equal(options.cache, "no-store");
      assert.equal(options.headers["Content-Type"], undefined);
      assert.ok(options.signal instanceof AbortSignal);
      return new Response(JSON.stringify({ sensor: { ...sensor, frameUrl: "/api/v1/media?key=frame" } }));
    };
    const result = await lookupSensor(" CAM-001 ", "equipment-1", "external", controller.signal);
    assert.deepEqual(result, sensor);
    globalThis.fetch = async () => new Response(JSON.stringify({ request_id: "req-404", error: { code: "NOT_FOUND", message: "Mapping not found", fields: [{ path: "equipmentId" }] } }), { status: 404 });
    let response;
    await assert.rejects(lookupSensor("CAM-001", "equipment-1", "external", undefined, (value) => { response = value; }), error => {
      assert.equal(error.status, 404);
      assert.equal(error.code, "NOT_FOUND");
      assert.deepEqual(error.fields, [{ path: "equipmentId" }]);
      assert.match(sensorLookupErrorMessage(error), /서버 등록 상태.*req-404/);
      return true;
    });
    assert.equal(response.status, 404);
    assert.equal(response.requestId, "req-404");
    assert.equal(response.body.error.fields[0].path, "equipmentId");
    globalThis.fetch = async () => new Response(JSON.stringify({ sensor: { ...sensor, equipmentId: null } }));
    assert.equal((await lookupSensor("CAM-001", "equipment-1", "external")).equipmentId, null);
  } finally { globalThis.fetch = originalFetch; await server.close(); }
});
