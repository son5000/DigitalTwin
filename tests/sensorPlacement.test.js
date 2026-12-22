import test from "node:test";
import assert from "node:assert/strict";
import { normalizeSensorBinding } from "../src/features/digitalTwin/editor/model/equipmentDetailModel.js";
import { createEquipmentCoordinateFrame } from "../src/features/digitalTwin/editor/model/equipmentCoordinateFrame.js";
import { getSensorMountPose } from "../src/features/digitalTwin/editor/model/equipmentEnclosure.js";
import { referenceSpaces, sensorReference } from "../src/features/digitalTwin/editor/model/sensorReference.js";
import { sensorPlacementArea } from "../src/features/digitalTwin/editor/model/sensorPlacement.js";

const host = { id: "cab", dimensions: { width: 2, height: 3, depth: 1 } };
const cabinet = { ...host, enclosure: { enabled: true, thickness: .02, doorCount: 1, rear: { doorCount: 1 } } };
const sensor = (patch) => normalizeSensorBinding({ equipmentIds: ["cab"], mountMode: "EQUIPMENT", deviceKind: "THERMAL",
  position: { x: .24, y: 1, z: -.25 }, rotation: { x: .1, y: .2, z: .3 }, ...patch });
const close = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-9, `${value} != ${expected}`);

test("면에 부착한 센서는 지정 축만 이동하고 설치 거리와 방향은 유지한다", () => {
  const mount = { equipmentId: "cab", surfaceId: "body-front", u: .32, v: 1.1, offset: .037 };
  const area = sensorPlacementArea(sensor({ surfaceMount: mount }), host);
  for (const y of [0, 1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4, 1, 5 / 8]) {
    assert.deepEqual(area.move({ y }), { surfaceMount: { ...mount, v: 3 * y } });
  }
  assert.deepEqual(area.move({ x: .5 }), { surfaceMount: { ...mount, u: 1 } });
  assert.deepEqual(area.move({ x: .5, y: .5 }), { surfaceMount: { ...mount, u: 1, v: 1.5 } });
  assert.equal(area.move({ z: .5 }), null);
  assert.equal(area.move({ x: Infinity }), null);
  assert.equal(area.move({ y: 1.01 }), null);
  assert.equal(area.move({ x: -.01 }), null);
});

test("0과 1은 선택한 칸의 양 끝이며 다시 읽어도 같은 공간에 남는다", () => {
  const divided = { ...cabinet, enclosure: { ...cabinet.enclosure, interiorPartition: { layout: "STACKED", count: 3 } } };
  const middle = referenceSpaces(divided).find((slot) => slot.side === "FRONT" && slot.index === 1);
  const item = sensor({ referenceKey: middle.id });
  const area = sensorPlacementArea(item, divided);
  for (const ratio of [0, 1]) {
    const patch = area.move({ x: ratio, y: ratio, z: ratio });
    const placed = sensorPlacementArea(sensor({ ...item, ...patch }), divided);
    for (const key of ["x", "y", "z"]) close(placed.distances[key], area.lengths[key] * ratio);
    close(patch.position.y, middle.origin.y + middle.dimensions.height * ratio);
  }
});

test("분할 공간의 아래쪽에서 높이를 계산하고 문이 열려도 부착 좌표는 같다", () => {
  const divided = { ...cabinet, enclosure: { ...cabinet.enclosure, interiorPartition: { layout: "STACKED", count: 2 } } };
  const top = referenceSpaces(divided).find((slot) => slot.side === "FRONT" && slot.index === 1);
  const item = sensor({ referenceKey: top.id,
    surfaceMount: { equipmentId: "cab", surfaceId: "door-0-inside", u: .1, v: .2, offset: .03 } });
  const opened = { ...divided, enclosure: { ...divided.enclosure, doors: [{ open: true, angle: 115 }] } };
  const patch = sensorPlacementArea(item, divided).move({ y: 2 / 3 });
  assert.deepEqual(sensorPlacementArea(item, opened).move({ y: 2 / 3 }), patch);
  close(getSensorMountPose({ ...item, ...patch }, divided).position.y, top.origin.y + top.dimensions.height * 2 / 3);
  assert.equal(patch.surfaceMount.u, .1);
});

test("뒷면 서랍과 앞면 기준 좌표에서 가로 방향과 깊이를 구분한다", () => {
  const scanSlotMount = { equipmentId: "cab", side: "REAR", index: 0, position: { x: .4, y: .7, z: -.3 } };
  const rear = sensor({ scanSlotMount });
  const area = sensorPlacementArea(rear, cabinet);
  const patch = area.move({ x: .25, y: .5 });
  close(patch.position.x, .49);
  close(patch.position.y, 1.5);
  assert.equal(patch.scanSlotMount.position.z, -.3);
  const front = { ...rear, referenceKey: "INTERIOR:FRONT:0" };
  const changed = sensorPlacementArea(front, cabinet).move({ x: .25, z: .75 });
  close(changed.position.x, -.49);
  close(changed.scanSlotMount.position.x, 1.47);
  close(changed.scanSlotMount.position.y, .7);
  close(changed.scanSlotMount.position.z, -.24);
  assert.equal(changed.scanSlotMount.side, "REAR");
});

test("월드 좌표에서도 회전된 설비의 기준 공간 크기로 센서 중심을 배치한다", () => {
  const equipment = { ...cabinet, position: { x: 5, y: 1, z: 3 }, rotation: { y: Math.PI / 2 } };
  const item = sensor({ referenceKey: "INTERIOR:REAR:0", mountMode: "WORLD", position: { x: 4.8, y: 1.5, z: 3.4 } });
  const area = sensorPlacementArea(item, equipment);
  const plane = area.move({ x: .5, y: .5 });
  close(plane.position.x, 4.8);
  close(plane.position.y, 2.5);
  close(plane.position.z, 3);
  const center = area.move({ x: .5, y: .5, z: .5 });
  close(center.position.x, 5);
  const local = sensorReference({ ...item, ...center }, equipment).position;
  close(local.x, .98);
  close(local.y, 1.48);
  close(local.z, -.48);
});

test("사용자 지정 원점이 달라도 설비 중심은 같고 사라진 공간은 이동하지 않는다", () => {
  const equipment = { ...host, metadata: { coordinateFrame: createEquipmentCoordinateFrame(host, [4, 5, 6], Math.PI / 2) } };
  const area = sensorPlacementArea(sensor({}), equipment);
  const center = area.move({ x: .5, y: .5, z: .5 }).position;
  close(center.x, 0);
  close(center.y, 1.5);
  close(center.z, 0);
  assert.equal(sensorPlacementArea(sensor({ referenceKey: "INTERIOR:FRONT:9" }), cabinet), null);
  assert.equal(sensorPlacementArea(sensor({ placementMode: "IMAGE_ONLY" }), host), null);
});
