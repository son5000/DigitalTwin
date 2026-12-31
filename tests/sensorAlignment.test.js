import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as THREE from "three";
import { planSensorAlignment, SENSOR_LAYOUTS, sensorPlacementSnapshot } from "../src/features/digitalTwin/editor/model/sensorAlignment.js";
import { freePlacement } from "../src/features/digitalTwin/editor/model/sensorPlacement.js";
import { getSetupStepValidation } from "../src/features/digitalTwin/editor/model/equipmentSetup.js";
import { createEquipmentCoordinateFrame } from "../src/features/digitalTwin/editor/model/equipmentCoordinateFrame.js";
import { getSensorMountPose, getSensorMountSurfaces, sensorRotationTowardEquipment } from "../src/features/digitalTwin/editor/model/equipmentEnclosure.js";
import { normalizeEquipmentDetailSnapshot, normalizeSensorBinding, createId, SENSOR_DEVICE_CAPABILITIES } from "../src/features/digitalTwin/editor/model/equipmentDetailModel.js";
import { planMonitoringRemoval } from "../src/features/digitalTwin/editor/model/monitoringRelations.js";
import { resolveImageObservation } from "../src/features/digitalTwin/editor/model/imageObservation.js";
import { ultrasonicGroupChange, ultrasonicGroupOptions, ultrasonicPlacement, serializeSensorPlacements } from "../src/features/digitalTwin/editor/model/ultrasonicPlacement.js";

const equipment = { id: "E", dimensions: { width: 1.2, height: 1, depth: .6 }, enclosure: { enabled: false } };
const sensors = Array.from({ length: 3 }, (_, i) => normalizeSensorBinding({ id: `S${i}`, equipmentIds: ["E"], name: `센서 ${i}`,
  mountMode: "EQUIPMENT", position: { x: -.3 + i * .3, y: .25 + i * .25, z: .3 }, rotation: { x: .1, y: .2, z: .3 },
  serialNumber: `serial-${i}`, serverSensorId: `server-${i}`, calibrationConfirmed: true }));
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);
function plan(options = {}, selected = sensors, host = equipment, surface = "body-front") {
  const result = planSensorAlignment(host, selected, surface, options);
  assert.equal(result.error, ""); return result;
}

function createMonitoringHarness(initialPreset = {}) {
  const slots = []; let cursor = 0, updates = 0;
  let viewerPreset = initialPreset;
  const source = readFileSync(new URL("../src/features/digitalTwin/editor/store/useMonitoringState.js", import.meta.url), "utf8")
    .replace(/^import[\s\S]*?;\r?\n/gm, "").replace("export default function", "function");
  const hook = runInNewContext(`${source}\nuseMonitoringState`, {
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === "function" ? initial() : initial;
      return [slots[index], (next) => { updates++; slots[index] = typeof next === "function" ? next(slots[index]) : next; }];
    },
    useCallback: (fn) => fn, useMemo: (fn) => fn(), useEffect() {},
    readProjects: () => ({ activeId: "test" }),
    normalizeEquipmentDetailSnapshot, planMonitoringRemoval, resolveImageObservation,
    normalizeSensorBinding, createId, SENSOR_DEVICE_CAPABILITIES, getSensorMountSurfaces, sensorRotationTowardEquipment,
  });
  const render = () => { cursor = 0; return hook({ equipment: [equipment], viewerPreset, setViewerPreset: (fn) => { viewerPreset = fn(viewerPreset); } }); };
  return { render, updates: () => updates, preset: () => viewerPreset };
}

test("상태 훅에서 삭제 취소는 원본을 유지하고 승인 시 선택 상태와 카메라까지 한 번에 정리한다", () => {
  const { render, preset } = createMonitoringHarness({ virtualCameras: { E: [{ id: "camera", name: "앞" }] } });
  const snapshot = { sensorBindings: [sensors[0]], observationPoints: [
    { id: "roi", equipmentId: "E", virtualCameraRegion: { cameraId: "camera" }, thermalBinding: { sensorId: "S0" } },
  ], serverBindings: [{ id: "link", equipmentId: "E", sourceDeviceId: "S0", observationPointId: "roi" }] };
  render().actions.hydrateMonitoringState(snapshot);
  const { actions } = render();
  actions.selectObservationPoint("roi");
  actions.selectMonitoringDevice("S0");
  actions.selectMonitoringBinding("link");
  assert.equal(actions.removeMonitoringItems({ sensorId: "S0" }, () => false), false);
  assert.equal(render().selectedObservationPoint.id, "roi");
  assert.equal(preset().virtualCameras.E.length, 1);
  assert.equal(actions.removeMonitoringItems({ sensorId: "S0" }, (plan) => plan.pointCount === 1), true);
  const next = render();
  assert.equal(preset().virtualCameras.E.length, 0);
  for (const key of ["selectedObservationPoint", "selectedSensorBinding", "selectedServerBinding"]) assert.equal(next[key], null);
  for (const key of ["sensorBindings", "serverBindings", "observationPoints"]) assert.equal(next[key].length, 0);
});

test("설비기준 좌표도 직접 선택하고 표면 센서는 자동으로 묶으며 자유 배치만 단독 사용을 선택한다", () => {
  const { render } = createMonitoringHarness();
  const { actions } = render();
  actions.addMonitoringDevice("E", "ULTRASONIC", 2);
  const [first, second] = render().sensorBindings;
  const host = { ...equipment, metadata: { coordinateFrame: createEquipmentCoordinateFrame(equipment, [0, 0, 0], 0) } };
  const validate = (sensor) => getSetupStepValidation("SENSOR", { equipment: host,
    sensors: [{ ...sensor, serialNumber: "serial", serverSensorId: "7" }] });
  assert.equal(first.referenceKey, undefined);
  assert.equal(validate(first).target, "sensor-mount");
  for (const item of [first, second]) actions.updateMonitoringDevice(item.id, { referenceKey: "EQUIPMENT" });
  const [a, b] = render().sensorBindings;
  assert.equal(validate(a).target, "sensor-calibration");
  const group = (sensor) => ultrasonicPlacement(sensor, equipment).spaceId;
  assert.equal(group(a), group(b));
  const pose = getSensorMountPose(b, equipment);
  actions.updateMonitoringDevice(b.id, freePlacement(pose));
  const free = render().sensorBindings[1];
  assert.deepEqual(Object.values(free.position), pose.position.toArray());
  assert.deepEqual(Object.values(free.rotation), pose.rotation.toArray().slice(0, 3));
  assert.notEqual(group(a), group(free));
  actions.updateMonitoringDevice(b.id, { ultrasonicArray: { ...free.ultrasonicArray, groupName: "" } });
  assert.equal(group(a), group(render().sensorBindings[1]));
  actions.updateMonitoringDevice(b.id, { surfaceMount: b.surfaceMount, ultrasonicArray: { groupName: "old" } });
  assert.equal(group(a), group(render().sensorBindings[1]));
});

test("초음파 그룹에서 여러 센서를 선택하고 저장·복원 후 다른 센서 기준으로 분리한다", () => {
  const { render } = createMonitoringHarness();
  const { actions } = render();
  actions.addMonitoringDevice("E", "ULTRASONIC", 4);
  actions.addMonitoringDevice("E", "VISION");
  actions.addMonitoringDevice("E", "THERMAL");
  const [a, b, c, d] = render().sensorBindings;
  const options = (id) => {
    const items = render().sensorBindings;
    const anchor = items.find((item) => item.id === id);
    return ultrasonicGroupOptions(anchor, items, equipment, [], ultrasonicPlacement(anchor, equipment));
  };
  function select(anchor, target, checked) {
    const option = options(anchor.id).find(({ item }) => item.id === target.id);
    const current = render().sensorBindings.find((item) => item.id === anchor.id);
    render().actions.updateMonitoringDevice(target.id, ultrasonicGroupChange(current, option, checked));
  }
  assert.equal(options(a.id).length, 3);
  assert.ok(options(a.id).every((option) => !option.checked));
  actions.updateMonitoringDevice(b.id, { calibrationConfirmed: true });
  select(a, b, true);
  select(a, c, true);
  const saved = serializeSensorPlacements({ equipmentByFloorId: { floor: [equipment] } }, render().sensorBindings);
  assert.equal(saved[1].calibrationConfirmed, true);
  assert.deepEqual(saved[1].surfaceMount, b.surfaceMount);
  const ids = saved.slice(0, 4).map((item) => item.ultrasonicPlacement.spaceId);
  assert.equal(new Set(ids.slice(0, 3)).size, 1);
  assert.notEqual(ids[0], ids[3]);
  actions.hydrateMonitoringState(JSON.parse(JSON.stringify({ sensorBindings: saved })));
  assert.equal(options(b.id).filter((o) => o.checked).length, 2);
  select(b, c, false);
  assert.ok(options(a.id).find((o) => o.item.id === b.id).checked);
  assert.ok(options(c.id).every((o) => !o.checked));
  assert.ok(options(d.id).every((o) => !o.checked));
});

test("실제 상태 훅에서 복수 센서 생성·일괄 변경·되돌리기는 위치와 광학값을 복원한다", () => {
  const { render, updates } = createMonitoringHarness();
  let state = render();
  state.actions.addMonitoringDevice(equipment.id, "VISION", 3);
  state = render();
  assert.equal(state.sensorBindings.length, 3);
  assert.ok(state.sensorBindings.every((sensor) => sensor.deviceKind === "VISION" && sensor.placementMode === "PLACED"));
  const original = state.sensorBindings.map((sensor) => structuredClone(sensorPlacementSnapshot(sensor)));
  state.sensorBindings.forEach((sensor) => {
    const pose = getSensorMountPose(sensor, equipment);
    close(new THREE.Vector3(0, -1, 0).applyEuler(pose.rotation).dot(pose.surface.normal), -1);
  });
  const result = planSensorAlignment(equipment, state.sensorBindings, "body-back", {
    angleX: 15, angleY: 20, applyOptics: true, fieldOfView: 70, near: .2, far: 8,
  });
  assert.equal(result.error, "");
  const expected = result.patches.map(({ changes }, i) => sensorPlacementSnapshot({ ...state.sensorBindings[i], ...changes }));
  const beforeUpdates = updates();
  state.actions.updateMonitoringDevices(result.patches);
  assert.equal(updates() - beforeUpdates, 1, "선택한 센서를 한 번의 상태 갱신으로 변경");
  state = render();
  state.sensorBindings.forEach((sensor, i) => assert.equal(JSON.stringify(sensorPlacementSnapshot(sensor)), JSON.stringify(expected[i]), "되돌리기 활성 조건"));
  state.actions.updateMonitoringDevices(state.sensorBindings.map((sensor, i) => ({ id: sensor.id, changes: original[i] })));
  state = render();
  state.sensorBindings.forEach((sensor, i) => assert.equal(JSON.stringify(sensorPlacementSnapshot(sensor)), JSON.stringify(original[i])));
  state.actions.addMonitoringDevice(equipment.id, "ULTRASONIC");
  state.actions.addMonitoringDevice(equipment.id, "THERMAL");
  assert.deepEqual(Array.from(render().sensorBindings.slice(-2), (s) => s.deviceKind), ["ULTRASONIC", "THERMAL"]);
});

test("한 면의 9개 기준 위치에 단일 센서를 배치한다", () => {
  for (const anchorX of [0, .5, 1]) for (const anchorY of [0, .5, 1]) {
    const result = plan({ mode: "ALIGN", anchorX, anchorY, left: .1, right: .2, top: .1, bottom: .2 }, [sensors[0]]);
    close(result.points[0].u, .1 + .9 * anchorX); close(result.points[0].v, .2 + .7 * anchorY);
  }
});

test("균등·주변 균등·양끝·고정 간격은 서로 다른 위치를 계산한다", () => {
  const expected = { EVENLY: [.35, .6, .85], AROUND: [1 / 6 + .1, .6, 5 / 6 + .1], BETWEEN: [.1, .6, 1.1], FIXED: [.5, .6, .7] };
  for (const [spacing, xs] of Object.entries(expected)) {
    const result = plan({ spacing, left: .1, right: .1, gap: .1 });
    result.points.forEach((p, i) => { close(p.u, xs[i]); close(p.v, .5); });
  }
});

test("서로 다른 모형 크기를 고려해 빈 간격을 균등하게 배분한다", () => {
  const selected = sensors.map((s, i) => ({ ...s, markerDiameter: .05 * (i + 1) }));
  const result = plan({ basis: "EDGES", left: .1, right: .1 }, selected);
  const gaps = [result.points[0].u - .025 - .1,
    result.points[1].u - .05 - result.points[0].u - .025,
    result.points[2].u - .075 - result.points[1].u - .05,
    1.1 - result.points[2].u - .075];
  gaps.forEach((gap) => close(gap, .175));
});

test("가로·세로 맞춤은 다른 축과 기존 묶음의 간격을 보존한다", () => {
  const horizontal = plan({ mode: "ALIGN_X" }), vertical = plan({ mode: "ALIGN_Y" });
  horizontal.points.forEach((p, i) => { close(p.u, .6); close(p.v, sensors[i].position.y); });
  vertical.points.forEach((p, i) => { close(p.u, sensors[i].position.x + .6); close(p.v, .5); });
  const group = plan({ mode: "ALIGN", anchorX: 0, anchorY: 0 });
  close(group.points[1].u - group.points[0].u, .3); close(group.points[1].v - group.points[0].v, .25);
});

test("세로 고정 간격의 위·아래 정렬과 격자 채우기 순서를 보존한다", () => {
  for (const anchorY of [0, 1]) {
    const result = plan({ mode: "COLUMN", spacing: "FIXED", gap: .1, anchorY });
    close(result.points[0].v, anchorY ? .95 : .25); close(result.points[2].v, anchorY ? .75 : .05);
  }
  const row = plan({ mode: "GRID", columns: 2 }), col = plan({ mode: "GRID", columns: 2, fill: "COLUMNS" });
  close(row.points[0].v, row.points[1].v); close(col.points[0].u, col.points[1].u);
  assert.ok(row.points[0].v > row.points[2].v);
});

test("대각선과 원형을 포함한 모든 배치 방식은 유효한 면 좌표를 생성한다", () => {
  for (const mode of Object.keys(SENSOR_LAYOUTS)) {
    const result = plan({ mode });
    assert.equal(result.patches.length, 3);
    for (const patch of result.patches) assert.equal(getSensorMountPose({ ...sensors[0], ...patch.changes }, equipment).adjusted, false);
  }
  const up = plan({ mode: "DIAGONAL_UP" }), down = plan({ mode: "DIAGONAL_DOWN" });
  assert.ok(up.points[0].v < up.points[2].v); assert.ok(down.points[0].v > down.points[2].v);
  close(plan({ mode: "CIRCLE" }).points[0].u, .6);
});

test("면 밖 배치·과도한 여백·부족한 공간·비배치형 센서를 차단하고 겹침을 알린다", () => {
  for (const options of [{ left: 2 }, { gap: 2, spacing: "FIXED" }, { left: 0, right: 0, spacing: "BETWEEN" }, { gap: NaN }]) {
    assert.ok(planSensorAlignment(equipment, sensors, "body-front", options).error);
  }
  assert.ok(planSensorAlignment(equipment, [], "body-front").error);
  assert.ok(planSensorAlignment(equipment, [{ ...sensors[0], placementMode: "IMAGE_ONLY" }], "body-front").error);
  assert.ok(planSensorAlignment(equipment, sensors, "deleted-door").error);
  assert.equal(plan({ spacing: "FIXED", gap: 0 }).warnings.length, 1);
});

test("정렬 결과는 시리얼·데이터 연결을 바꾸지 않고 저장 후 같은 위치를 복원한다", () => {
  const result = plan({ mode: "GRID", columns: 2 });
  const restored = JSON.parse(JSON.stringify(sensors.map((sensor, i) => ({ ...sensor, ...result.patches[i].changes })))).map(normalizeSensorBinding);
  restored.forEach((sensor, i) => {
    assert.equal(sensor.serialNumber, sensors[i].serialNumber); assert.equal(sensor.serverSensorId, sensors[i].serverSensorId);
    assert.equal(sensor.calibrationConfirmed, false);
    const pose = getSensorMountPose(sensor, equipment);
    close(pose.position.x, result.points[i].u - .6); close(pose.position.y, result.points[i].v);
    assert.deepEqual(sensorPlacementSnapshot(sensor), sensorPlacementSnapshot({ ...sensors[i], ...result.patches[i].changes }));
  });
});

test("기준 면 6방향과 뒤쪽 문에서도 방향·문 열림을 따르고 전체 기준 면은 고정된다", () => {
  const cabinet = { ...equipment, shapeTemplateId: "CABINET_SINGLE", enclosure: { enabled: true, width: 1.2, height: 1, depth: .6,
    doorCount: 1, bodyLayout: "BACK_TO_BACK", rear: { doorCount: 1 } } };
  const surfaces = getSensorMountSurfaces(cabinet);
  for (const face of surfaces) {
    const result = plan({ mode: "ALIGN", direction: "NORMAL" }, [sensors[0]], cabinet, face.id);
    const applied = { ...sensors[0], ...result.patches[0].changes };
    const pose = getSensorMountPose(applied, cabinet);
    const direction = new THREE.Vector3(0, -1, 0).applyEuler(pose.rotation);
    close(direction.dot(face.normal), 1);
  }
  const applied = plan({ mode: "ALIGN" }, [sensors[0]], cabinet, "door-0-inside").patches[0].changes;
  const before = getSensorMountPose(applied, cabinet);
  const opened = { ...cabinet, enclosure: { ...cabinet.enclosure, doors: [{ open: true, angle: 90 }] } };
  const after = getSensorMountPose(applied, opened);
  assert.ok(before.position.distanceTo(after.position) > .1);
  const body = plan({ mode: "ALIGN" }, [sensors[0]], cabinet).patches[0].changes;
  close(getSensorMountPose(body, cabinet).position.distanceTo(getSensorMountPose(body, opened).position), 0);
});

test("새 면에 정렬하면서 기존 월드 방향을 유지할 수 있다", () => {
  const host = { ...equipment, position: { x: 3, y: 1, z: 4 }, rotation: { x: 0, y: .6, z: 0 } };
  const sensor = { ...sensors[0], mountMode: "WORLD" };
  const applied = plan({ mode: "ALIGN", direction: "KEEP" }, [sensor], host, "body-left").patches[0].changes;
  const pose = getSensorMountPose(applied, host);
  const world = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, .6, 0)).multiply(new THREE.Quaternion().setFromEuler(pose.rotation));
  const original = new THREE.Quaternion().setFromEuler(new THREE.Euler(sensor.rotation.x, sensor.rotation.y, sensor.rotation.z));
  close(Math.abs(world.dot(original)), 1);
});

test("앞뒤·양옆·위아래의 여러 위치에서도 기본 방향은 90도 단위의 면 수직 방향이다", () => {
  for (const face of getSensorMountSurfaces(equipment)) {
    const result = plan({}, sensors, equipment, face.id);
    for (const patch of result.patches) {
      const pose = getSensorMountPose(patch.changes, equipment);
      const direction = new THREE.Vector3(0, -1, 0).applyEuler(pose.rotation);
      close(direction.dot(face.normal), -1);
      close(new THREE.Vector3(0, 0, -1).applyEuler(pose.rotation).dot(face.up), 1);
      Object.values(patch.changes.rotation).forEach((angle) => close(angle / (Math.PI / 2), Math.round(angle / (Math.PI / 2))));
    }
  }
});

test("복수 센서 회전각·화각을 함께 적용하고 일반 센서의 광학값은 보존한다", () => {
  const selected = sensors.map((sensor, i) => ({ ...sensor, capabilities: i < 2 ? ["THERMAL"] : ["TEMPERATURE"] }));
  const baseline = plan({}, selected), result = plan({ angleX: 15, angleY: -20, angleZ: 30, applyOptics: true, fieldOfView: 70, near: .2, far: 8 }, selected);
  result.patches.forEach((patch, i) => {
    const oldRotation = baseline.patches[i].changes.rotation;
    const rotation = patch.changes.rotation;
    ["x", "y", "z"].forEach((axis, j) => close(rotation[axis], oldRotation[axis] + THREE.MathUtils.degToRad([15, -20, 30][j])));
    assert.equal(patch.changes.fieldOfView, i < 2 ? 70 : undefined);
  });
  assert.ok(planSensorAlignment(equipment, selected, "body-front", { applyOptics: true, near: 2, far: 1 }).error);
});

test("일괄 각도 지정은 위치·부착 기준을 유지하고 입력값과 일치하며 재적용해도 누적되지 않는다", () => {
  const selected = sensors.map((sensor, i) => ({ ...sensor, ...(i === 0 ? { surfaceMount: { equipmentId: "E", surfaceId: "body-back", u: .2, v: .3, offset: .025 } }
    : i === 1 ? { scanSlotMount: { equipmentId: "E", kind: "FACE", side: "LEFT", index: 0, position: { x: .1, y: .2, z: -.03 } } } : { mountMode: "WORLD" }) }));
  const options = { applyPosition: false, direction: "ABSOLUTE", angleX: 90, angleY: -180, angleZ: 30 };
  const result = planSensorAlignment(equipment, selected, null, options);
  assert.equal(result.error, "");
  const applied = selected.map((sensor, i) => {
    const patch = result.patches[i].changes;
    for (const key of ["position", "surfaceMount", "scanSlotMount", "mountMode", "fieldOfView"]) assert.equal(key in patch, false);
    close(patch.rotation.x, Math.PI / 2); close(patch.rotation.y, -Math.PI); close(patch.rotation.z, Math.PI / 6);
    return normalizeSensorBinding({ ...sensor, ...patch });
  });
  assert.deepEqual(planSensorAlignment(equipment, applied, null, options).patches, result.patches);
  const added = planSensorAlignment(equipment, applied, null, { ...options, direction: "KEEP", angleX: 10, angleY: 0, angleZ: 0 });
  added.patches.forEach(({ changes }) => close(changes.rotation.x, THREE.MathUtils.degToRad(100)));
});

test("화각만 보정하면 회전과 위치를 건드리지 않고 정렬 공간 조건도 적용하지 않는다", () => {
  const selected = sensors.map((sensor) => ({ ...sensor, capabilities: ["THERMAL"] }));
  const result = planSensorAlignment(equipment, selected, null, { applyPosition: false, applyRotation: false, applyOptics: true,
    fieldOfView: 65, near: .3, far: 9, left: 999 });
  assert.equal(result.error, "");
  result.patches.forEach(({ changes }) => assert.deepEqual(changes, { fieldOfView: 65, near: .3, far: 9, calibrationConfirmed: false }));
});

test("실측 면과 열린 문에서도 기본 방향은 지정한 면을 따르며 비스듬한 중심 조준을 하지 않는다", () => {
  const normals = { FRONT: [0, 0, -1], REAR: [0, 0, 1], LEFT: [1, 0, 0], RIGHT: [-1, 0, 0], TOP: [0, -1, 0], BOTTOM: [0, 1, 0] };
  for (const [side, normal] of Object.entries(normals)) {
    const rotation = sensorRotationTowardEquipment(equipment, { x: .12, y: .23, z: -.08 }, null, { side });
    close(new THREE.Vector3(0, -1, 0).applyEuler(new THREE.Euler(rotation.x, rotation.y, rotation.z)).dot(new THREE.Vector3(...normal)), 1);
    Object.values(rotation).forEach((angle) => close(angle / (Math.PI / 2), Math.round(angle / (Math.PI / 2))));
  }
  const cabinet = { ...equipment, enclosure: { enabled: true, doorCount: 1, doors: [{ open: true, angle: 43 }] } };
  const surfaceMount = { equipmentId: "E", surfaceId: "door-0-inside", u: .15, v: .2, offset: .025 };
  const rotation = sensorRotationTowardEquipment(cabinet, null, surfaceMount);
  assert.deepEqual(rotation, { x: 0, y: 0, z: 0 });
  const pose = getSensorMountPose({ surfaceMount, rotation }, cabinet);
  close(new THREE.Vector3(0, -1, 0).applyEuler(pose.rotation).dot(pose.surface.normal), 1);
});
