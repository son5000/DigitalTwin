import test from "node:test";
import assert from "node:assert/strict";
import { Group } from "three";
import { ultrasonicPlacement } from "../src/features/digitalTwin/editor/model/ultrasonicPlacement.js";
import { viewerUltrasonicHotspots } from "../src/features/digitalTwin/editor/model/ultrasonicDirection.js";
import { resolveUltrasonicLocalization } from "../src/features/digitalTwin/editor/model/ultrasonicLocalization.js";
import { bindMonitoringLayers } from "../src/features/digitalTwin/editor/three/monitoringLayers.js";
import { regionReadings } from "../src/features/digitalTwin/editor/model/viewerRegionReadings.js";
import { createServer } from "vite";

const now = Date.parse("2026-12-29T01:16:14Z");
const measuredAt = new Date(now).toISOString(), validUntil = new Date(now + 15000).toISOString();
const equipment = { id: "box", enclosure: { enabled: true, width: 1, height: 2, depth: 2,
  thickness: .02, doorCount: 1, rear: { doorCount: 1 }, bodyLayout: "SINGLE" } };
const sensors = ["7", "8"].map((id, i) => ({ id: "mount" + id, serverSensorId: id, equipmentIds: ["box"],
  capabilities: ["ULTRASONIC"], mountMode: "EQUIPMENT", name: "sensor " + id,
  position: { x: .12, y: 1, z: i ? -.9 : .9 }, rotation: { x: i ? -Math.PI / 2 : Math.PI / 2, y: 0, z: 0 } }));
const [front, rear] = sensors.map((s) => ultrasonicPlacement(s, equipment));
const group = { mode: "POSITION_3D", source: "PHYSICAL_NORMALIZED", modelVersion: "v1",
  projectRevision: 12, measuredAt, validUntil, spaceId: front.spaceId };
const point = { ...front, ...group, representation: "ACTUAL", position: [.42, .76, -.45],
  supportSensorIds: ["7", "8"], referenceBindingId: "mount7", radius: .09, confidence: "PROVISIONAL" };
const angles = [{ sensorId: "7", localAzimuthDeg: 135, measuredAt }];
function data(changes = {}, hotspots = [point]) {
  return { projectId: "project", revision: 12, hotspots, ultrasonicLocalization: { version: 1, groups: [{ ...group, ...changes }] },
    audioSources: [{ sensorId: "7", equipmentId: "box", directions: [{ sensorId: "7", bearingDeg: 0, measuredAt, quality: "GOOD" }] }] };
}
const read = (input, bindings = sensors) => resolveUltrasonicLocalization(input, equipment, bindings, "v1", now);
const points = (input) => viewerUltrasonicHotspots(input, equipment, sensors, "v1", now);

test("프로젝트 snapshot의 위치 판정과 센서별 FFT를 에디터에서도 보존한다", async () => {
  const vite = await createServer({ configFile: false, envDir: false, optimizeDeps: { noDiscovery: true, entries: [] },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null }, define: {
      "import.meta.env.VITE_MONITORING_API_BASE": JSON.stringify("https://sensor.invalid/api/fe/v1"),
      "import.meta.env.VITE_PROJECT_API_BASE": JSON.stringify("https://sensor.invalid/api/v1"),
    } });
  const original = globalThis.fetch;
  try {
    const { loadEditorSensorSnapshot } = await vite.ssrLoadModule("/src/features/digitalTwin/editor/api/editorSensorSnapshot.js");
    const payload = { ...data({ mode: "DIRECTION", unresolvedAzimuths: angles }, []), equipmentId: "box", enclosureUid: "cab",
      slots: [{ sensor_type: "ULTRASONIC", sensor_id: "7", slot_id: "10", status: "ONLINE" }],
      readings: [{ sensor_id: "7", level_db: -80, unit: "dBFS", measuredAt, spectrum: [[20000, -80]] }], server_time: measuredAt };
    globalThis.fetch = async (url) => {
      if (url.includes("/equipment-mappings?")) return Response.json({ data: { projectId: "project", equipmentId: "box", enclosureUid: "cab" } });
      assert.equal(url, "https://sensor.invalid/api/fe/v1/projects/project/equipment/box/snapshot?view_type=ULTRASONIC");
      return Response.json({ data: payload });
    };
    const request = JSON.stringify(["ULTRASONIC", "7", "project", "box", false]);
    const { frame } = await loadEditorSensorSnapshot(request, new AbortController().signal);
    assert.deepEqual(frame.ultrasonicLocalization, payload.ultrasonicLocalization);
    assert.equal(frame.unit, "dBFS");
    assert.deepEqual(frame.readings[0].spectrum, [[20000, -80]]);
    payload.equipmentId = "other";
    await assert.rejects(loadEditorSensorSnapshot(request, new AbortController().signal), /스냅샷/);
  } finally { globalThis.fetch = original; await vite.close(); }
});

test("실물 각도·FFT, 단일 어레이와 공유 135° 보류는 표시용 교점이나 중간점을 만들지 않는다", () => {
  const legacy = data();
  delete legacy.ultrasonicLocalization;
  assert.deepEqual(points(legacy), []);
  assert.deepEqual(points(data({}, [])), []);
  for (const mode of ["DIRECTION", "WITHHELD"]) {
    const snapshot = data({ mode, unresolvedAzimuths: angles, reasons: ["SHARED_DIRECTION"] });
    assert.deepEqual(points(snapshot), []);
    const bearing = read(snapshot).groups[0].bearings[0];
    assert.equal(bearing.angle, 135);
    assert.equal(bearing.direction, null);
    assert.equal(Boolean(bearing.installation), mode === "DIRECTION");
  }
  assert.deepEqual(points(data({}, [{ ...point, supportSensorIds: ["7", "7"] }])), []);
});

test("앞뒤 기준이 다른 같은 공용 공간에서 센서 이동량을 더하지 않고 두 후보를 유지한다", () => {
  assert.equal(front.spaceId, rear.spaceId);
  const result = points(data({}, [point, { ...point, ...rear, referenceBindingId: "mount8", position: [.54, .76, -1.51] }]));
  assert.equal(result.length, 2);
  for (const item of result) {
    assert.deepEqual(item.modelPosition.map((n) => +n.toFixed(4)), [-.06, .78, .53]);
    assert.deepEqual(item.supportNames, ["sensor 7", "sensor 8"]);
    assert.equal(item.confidence, "PROVISIONAL");
  }
});

test("설비 기준 좌표와 정면 투영은 일치하며 잠정 후보는 ROI의 초음파 측정값이 아니다", () => {
  const bindings = sensors.map((s) => ({ ...s, referenceKey: "EQUIPMENT" }));
  const placement = ultrasonicPlacement(bindings[0], equipment);
  const input = { ...group, ...placement, referenceBindingId: "mount7", supportSensorIds: ["7", "8"],
    representation: "ACTUAL", confidence: "PROVISIONAL", quality: "GOOD", position: [.42, .76, -.45],
    frontProjection: { x: .42, y: .76, depth: -.45, plane: "REFERENCE_XY", unit: "m" }, radius: .09, db: 80 };
  const result = read(data({}, [input]), bindings);
  assert.equal(result.hotspots.length, 1);
  const [candidate] = result.hotspots;
  assert.deepEqual(candidate.modelPosition.map((v) => +v.toFixed(4)), [-.08, .76, .55]);
  assert.equal(candidate.position[0], candidate.frontProjection.x);
  assert.equal(candidate.position[1], candidate.frontProjection.y);
  const roi = { id: "roi", equipmentId: "box", measurements: [{ id: "m", metric: "GENERAL" }],
    localPosition: { x: .42, y: .76, z: -.45 }, radius: 1 };
  assert.deepEqual(regionReadings(roi, null, bindings, equipment, result.hotspots, "v1", now), []);
});

test("설비·프로젝트·버전·기준·그룹 불일치 및 만료 후보를 거부한다", () => {
  for (const patch of [{ equipmentId: "other" }, { projectId: "other" }, { projectRevision: 11 }, { modelVersion: "old" },
    { spaceId: "other" }, { validUntil: measuredAt }, { referenceBindingId: "missing" }, { supportSensorIds: ["7", "9"] },
    { slotFrame: null }, { slotFrame: { ...point.slotFrame, rotationY: Math.PI } }, { position: [1, NaN, 0] }]) {
    assert.deepEqual(points(data({}, [{ ...point, ...patch }])), []);
  }
  assert.deepEqual(read(data(), [sensors[0], { ...sensors[1], ultrasonicArray: { groupName: "other" } }]).hotspots, []);
  assert.deepEqual(points(data({ projectRevision: 11 })), []);
  assert.deepEqual(points(data({ validUntil: measuredAt })), []);
  const { ultrasonicLocalization, ...live } = data();
  live.equipment = [{ equipmentId: "box", ultrasonicLocalization, ultrasonicRevision: 12 }];
  assert.equal(points(live).length, 1);
  live.equipment[0].ultrasonicRevision = 13;
  assert.deepEqual(points(live), []);
});

test("문 개방·미확인, 방향 전환, 표현 변경, 만료·단절 시 표시를 철회한다", () => {
  const object = new Group(), actual = new Group(), proxy = new Group();
  const options = { equipmentId: "box", equipment, model: { version: "v1" }, now };
  const layer = bindMonitoringLayers({ renderedEquipment: new Map([["box", { object, actual, proxy }]]), getOptions: () => ({ ...options }) });
  const render = (snapshot) => {
    options.localizationGroups = read(snapshot).groups;
    layer.update();
    return object.children.map((o) => o.userData.ultrasonicLocation);
  };
  for (const doorState of ["OPEN", "UNKNOWN"]) {
    assert.deepEqual(render(data()), ["candidate", "radius"]);
    assert.equal(object.children[1].geometry.parameters.radius, .09);
    const blocked = data({ doorState, unresolvedAzimuths: angles });
    assert.deepEqual(render(blocked), []);
    assert.equal(read(blocked).groups[0].bearings[0].angle, 135);
  }
  assert.deepEqual(render(data({ mode: "DIRECTION", unresolvedAzimuths: angles })), ["installation"]);
  assert.deepEqual(render(data({ mode: "DIRECTION", directions: [{ ...angles[0], direction: [0, 0, -1],
    referenceBindingId: "mount7", coordinateSpace: "SCAN_SLOT" }] })), ["installation", "direction", "direction"]);
  assert.deepEqual(render(null), []);
  actual.visible = false;
  assert.deepEqual(render(data()), []);
  actual.visible = true;
  assert.equal(render(data()).length, 2);
  options.now = now + 15000;
  assert.deepEqual(render(data()), []);
  layer.dispose();
});
