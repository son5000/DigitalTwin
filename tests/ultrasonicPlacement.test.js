import test from "node:test";
import assert from "node:assert/strict";
import { Vector3 } from "three";
import { normalizeSensorBinding } from "../src/features/digitalTwin/editor/model/equipmentDetailModel.js";
import { getEnclosureInteriorScanEntries, getSensorMountPose, scanSlotPositionToModel, sensorRotationTowardEquipment } from "../src/features/digitalTwin/editor/model/equipmentEnclosure.js";
import { createEquipmentCoordinateFrame, resultPositionToModel } from "../src/features/digitalTwin/editor/model/equipmentCoordinateFrame.js";
import { ultrasonicPlacement, serializeSensorPlacements, ultrasonicGroupOptions, ultrasonicGroupChange } from "../src/features/digitalTwin/editor/model/ultrasonicPlacement.js";
import { createSensorMarker } from "../src/features/digitalTwin/editor/three/sensorPresentation.js";
import { calibrationPayload } from "../src/features/digitalTwin/editor/model/monitoringContract.js";
import { equipmentReferenceLabel, referencePositionToSensor, referenceSpaces, sensorReference, spaceReferenceLabel } from "../src/features/digitalTwin/editor/model/sensorReference.js";

const cabinet = { id: "cabinet", enclosure: { enabled: true, width: 2, height: 2, depth: 1, thickness: .02,
  doorCount: 2, doorLayout: "SIDE_BY_SIDE" } };
const sensor = (patch) => normalizeSensorBinding({ id: "s", equipmentIds: ["cabinet"], mountMode: "EQUIPMENT",
  deviceKind: "ULTRASONIC", position: { x: -.5, y: .8, z: .1 }, ...patch });
const close = (a, b) => assert.ok(new Vector3(...a).distanceTo(new Vector3(...b)) < 1e-8, `${a} != ${b}`);

const through = { ...cabinet, enclosure: { ...cabinet.enclosure, doorCount: 1, rear: { doorCount: 1 } } };

test("표면 센서의 선택한 공간이 기존 개별 그룹보다 우선하며 보정·저장·복원 시 일치한다", () => {
  const [left, right] = referenceSpaces(cabinet);
  const placed = (id, slot) => sensor({ id, referenceKey: slot.id,
    surfaceMount: { equipmentId: cabinet.id, surfaceId: "bottom", u: .4, v: .5, offset: .025 },
    ultrasonicArray: { groupName: id, spaceKey: "EQUIPMENT", firstChannelSide: "RIGHT" } });
  const items = [placed("a", left), placed("b", left), placed("c", right)];
  const saved = serializeSensorPlacements({ siteObjects: [cabinet] }, items);
  assert.equal(saved[0].ultrasonicPlacement.spaceId, saved[1].ultrasonicPlacement.spaceId);
  assert.notEqual(saved[0].ultrasonicPlacement.spaceId, saved[2].ultrasonicPlacement.spaceId);
  for (const item of saved) {
    assert.equal(item.spaceMembership.physicalKey, item.referenceKey);
    assert.equal(item.ultrasonicArray.groupName, "");
    assert.equal(item.ultrasonicArray.firstChannelSide, "RIGHT");
    const restored = normalizeSensorBinding(JSON.parse(JSON.stringify(item)));
    assert.deepEqual(calibrationPayload("P", cabinet, restored).ultrasonicPlacement, item.ultrasonicPlacement);
  }
});

test("양면 공용 공간은 스캔 1개와 앞뒤 원점 2개를 사용하며 뒷문 센서도 앞 기준을 선택할 수 있다", () => {
  const frames = referenceSpaces(through);
  assert.equal(getEnclosureInteriorScanEntries(through).length, 1);
  assert.deepEqual(frames.map(spaceReferenceLabel), ["기준 1 · 앞면 · 공용 공간", "기준 2 · 뒷면 · 공용 공간"]);
  close(Object.values(frames[0].origin), [-.98, .02, .48]);
  close(Object.values(frames[1].origin), [.98, .02, -.48]);
  const onDoor = (id, surfaceId) => sensor({ id, surfaceMount: { equipmentId: through.id, surfaceId, u: .3, v: .5, offset: .05 } });
  const front = onDoor("f", "door-0-inside"), rear = onDoor("r", "rear-door-0-inside");
  const first = ultrasonicPlacement(front, through), second = ultrasonicPlacement(rear, through);
  assert.equal(first.scanSlot.side, "FRONT");
  assert.equal(second.scanSlot.side, "REAR");
  assert.equal(first.spaceId, second.spaceId);
  close(second.position, [1.66, .5, -.05]);
  const changed = { ...rear, referenceKey: frames[0].id };
  const [saved] = serializeSensorPlacements({ equipmentByFloorId: { floor: [through] } }, [changed]);
  const restored = normalizeSensorBinding(JSON.parse(JSON.stringify(saved)));
  const record = ultrasonicPlacement(restored, through);
  assert.equal(record.scanSlot.side, "FRONT");
  assert.equal(record.spaceId, second.spaceId);
  close(record.position, [.3, .5, -.91]);
  close(record.channelAxis, [-second.channelAxis[0], second.channelAxis[1], -second.channelAxis[2]]);
  close(resultPositionToModel(record, through), resultPositionToModel(second, through));
  close(resultPositionToModel(second, through), getSensorMountPose(rear, through).position.toArray());
  assert.equal(ultrasonicGroupOptions(front, [front, rear], through, frames, first)[0].checked, true);
  const opened = { ...through, enclosure: { ...through.enclosure, rear: { doorCount: 1, doors: [{ open: true }] } } };
  assert.equal(ultrasonicPlacement(rear, opened).spaceId, first.spaceId);
  assert.equal(ultrasonicPlacement(rear, opened).scanSlot.side, "REAR");
});

test("양면 캐비넷의 실측·비전·열화상 센서는 설치면으로 기본 원점을 고르고 좌표를 복원한다", () => {
  for (const deviceKind of ["ULTRASONIC", "VISION", "THERMAL"]) {
    const item = sensor({ deviceKind, scanSlotMount: { equipmentId: through.id, side: "REAR", index: 0, position: { x: .4, y: .2, z: -.3 } } });
    for (const referenceKey of [undefined, "INTERIOR:FRONT:0"]) {
      const changed = { ...item, referenceKey };
      const [saved] = serializeSensorPlacements({ roomScenes: { r: { equipment: [through] } } }, [changed]);
      const field = deviceKind === "ULTRASONIC" ? "ultrasonicPlacement" : "referencePose";
      const record = saved[field];
      assert.equal(record.scanSlot.side, referenceKey ? "FRONT" : "REAR");
      assert.deepEqual(record, calibrationPayload("p", through, changed)[field]);
      close(resultPositionToModel(record, through), [.58, .22, -.18]);
    }
  }
});

test("공용 칸의 서로 다른 폭을 반영해 뒷면 기준을 만들고 앞뒤 분리형에서는 추가하지 않는다", () => {
  const divided = { ...through, enclosure: { ...through.enclosure, doorCount: 2, doorRatios: [.3, .7] } };
  const frames = referenceSpaces(divided);
  assert.equal(frames.length, 4);
  for (const i of [0, 2]) {
    const front = frames[i], rear = frames[i + 1];
    assert.equal(rear.physicalKey, front.id);
    close(Object.values(rear.origin), [front.origin.x + front.dimensions.width, front.origin.y, -.48]);
  }
  const split = { ...through, enclosure: { ...through.enclosure, bodyLayout: "BACK_TO_BACK" } };
  assert.deepEqual(referenceSpaces(split), getEnclosureInteriorScanEntries(split));
  assert.deepEqual(referenceSpaces(cabinet), getEnclosureInteriorScanEntries(cabinet));
});

test("기준 좌표를 바꿔도 같은 공간의 그룹·실제 부착점은 유지하고 선택한 원점으로 수신 좌표를 복원한다", () => {
  const host = { ...cabinet, metadata: { coordinateFrame: createEquipmentCoordinateFrame(cabinet, [-1, 0, .5], 0) } };
  const slots = referenceSpaces(host);
  assert.equal(equipmentReferenceLabel(host), "설비 기준좌표 v1");
  assert.deepEqual(slots.map(spaceReferenceLabel), ["공간 1 · 앞 · 왼쪽 공간", "공간 2 · 앞 · 오른쪽 공간"]);
  const a = sensor({ scanSlotMount: { equipmentId: host.id, side: "FRONT", index: 0, position: { x: .25, y: .7, z: -.2 } } });
  const b = sensor({ id: "second" });
  const original = ultrasonicPlacement(a, host);
  const point = getSensorMountPose(a, host).position.toArray();
  for (const referenceKey of ["EQUIPMENT", slots[1].id, null]) {
    const item = normalizeSensorBinding({ ...a, referenceKey });
    const record = ultrasonicPlacement(item, host);
    const reference = sensorReference(item, host);
    assert.equal(record.spaceId, original.spaceId);
    assert.equal(reference.key, referenceKey || slots[0].id);
    assert.equal(ultrasonicGroupOptions(item, [item, b], host, slots, record)[0].checked, true);
    close(resultPositionToModel(record, host), point);
    close(Object.values(referencePositionToSensor(reference.position, reference, item, host)), point);
    close(getSensorMountPose(item, host).position.toArray(), point);
    if (referenceKey) assert.notDeepEqual(record.position, original.position);
  }
});

test("비전·열화상 월드 좌표에서 뒤쪽 공간으로 전환하고 저장 후 복원한다", () => {
  const host = { ...cabinet, position: { x: 2, y: 1, z: 3 }, rotation: { y: Math.PI / 2 },
    enclosure: { ...cabinet.enclosure, bodyLayout: "BACK_TO_BACK", rear: { doorCount: 1 } } };
  const rear = referenceSpaces(host).find((slot) => slot.side === "REAR");
  for (const deviceKind of ["VISION", "THERMAL"]) {
    const item = sensor({ deviceKind, mountMode: "WORLD", position: { x: 2.5, y: 1.4, z: 3.1 } });
    assert.equal(sensorReference(item, host).key, "EQUIPMENT");
    const changed = { ...item, referenceKey: rear.id };
    const view = sensorReference(changed, host);
    close(Object.values(referencePositionToSensor(view.position, view, changed, host)), Object.values(item.position));
    const [saved] = serializeSensorPlacements({ equipmentByFloorId: { floor: [host] } }, [changed]);
    const restored = normalizeSensorBinding(JSON.parse(JSON.stringify(saved)));
    assert.equal(restored.referenceKey, rear.id);
    assert.deepEqual(calibrationPayload("p", host, restored).referencePose, saved.referencePose);
    close(resultPositionToModel(saved.referencePose, host), view.pose.position.toArray());
    assert.equal(sensorReference(restored, cabinet).position, null);
    assert.equal(calibrationPayload("p", cabinet, restored).referencePose, null);
  }
});

test("초음파 모형 · 정면 네 방향, 8개 등간격 수음부, 1번 띠와 전송 방향이 일치한다", () => {
  const surfaceMount = { equipmentId: cabinet.id, surfaceId: "left", u: .3, v: 1, offset: .03 };
  for (const [side, axis] of [["LEFT", [0, 0, -1]], ["RIGHT", [0, 0, 1]], ["TOP", [0, -1, 0]], ["BOTTOM", [0, 1, 0]]]) {
    const item = sensor({ surfaceMount, rotation: sensorRotationTowardEquipment(cabinet, null, surfaceMount),
      ultrasonicArray: { orientation: axis[1] ? "VERTICAL" : "HORIZONTAL", firstChannelSide: side } });
    const marker = createSensorMarker(item);
    marker.rotation.copy(getSensorMountPose(item, cabinet).rotation);
    const model = marker.children[0].children[0];
    const size = model.children[0].geometry.parameters;
    assert.deepEqual([size.width, size.height, size.depth], [1, 1 / 3, 1 / 3]);
    const ports = model.children.filter((child) => child.userData.channel);
    assert.deepEqual(ports.map((child) => child.userData.channel), [1, 2, 3, 4, 5, 6, 7, 8]);
    const positions = ports.map((dot) => dot.getWorldPosition(new Vector3()));
    const step = positions[1].clone().sub(positions[0]);
    positions.forEach((p, i) => close(p.toArray(), positions[0].clone().addScaledVector(step, i).toArray()));
    close(step.normalize().toArray(), axis);
    const stripe = model.children.at(-1).getWorldPosition(new Vector3());
    assert.ok(stripe.distanceTo(positions[0]) < stripe.distanceTo(positions[7]));
    const placement = ultrasonicPlacement(item, cabinet);
    close(placement.channelAxis, axis);
    close(placement.forward, [1, 0, 0]);
    close(resultPositionToModel(placement, cabinet), getSensorMountPose(item, cabinet).position.toArray());
  }
});

test("내부 공간에 따라 3대와 1대를 구분하고, 공용 내부는 문 개수와 무관하게 묶는다", () => {
  const bindings = [-.7, -.4, -.1, .5].map((x, i) => sensor({ id: String(i), position: { x, y: .8, z: .1 } }));
  const records = bindings.map((s) => ultrasonicPlacement(s, cabinet));
  assert.deepEqual(records.map((r) => r.scanSlot.index), [0, 0, 0, 1]);
  assert.equal(new Set(records.slice(0, 3).map((r) => r.spaceId)).size, 1);
  assert.notEqual(records[0].spaceId, records[3].spaceId);
  close(records[0].position, [.28, .78, -.38]);
  const shared = { ...cabinet, enclosure: { ...cabinet.enclosure, interiorLayout: "SHARED" } };
  assert.equal(new Set(bindings.map((s) => ultrasonicPlacement(s, shared).spaceId)).size, 1);
  const groupIds = ["A", "A", " A ", "B"].map((groupName) => ultrasonicPlacement(sensor({ ultrasonicArray: { groupName } }), shared).spaceId);
  assert.equal(new Set(groupIds.slice(0, 3)).size, 1);
  assert.notEqual(groupIds[0], groupIds[3]);
  assert.notEqual(ultrasonicPlacement(bindings[0], { ...shared, id: "other" }).spaceId, records[0].spaceId);
});

test("초음파 그룹은 같은 설비의 복합 센서를 포함하고 다른 구획은 선택할 수 없다", () => {
  const anchor = sensor({ ultrasonicArray: { groupName: "A" } });
  const mixed = sensor({ id: "mixed", capabilities: ["THERMAL", "ULTRASONIC"], ultrasonicArray: { groupName: "A" } });
  const other = sensor({ id: "other", position: { x: .4, y: .8, z: .1 }, ultrasonicArray: { groupName: "A" } });
  const items = [anchor, mixed, other, sensor({ id: "another", equipmentIds: ["other"] })];
  const options = ultrasonicGroupOptions(anchor, items, cabinet, getEnclosureInteriorScanEntries(cabinet), ultrasonicPlacement(anchor, cabinet));
  assert.deepEqual(options.map((o) => [o.item.id, o.checked]), [["mixed", true], ["other", false]]);
  assert.equal(options[1].reason, "다른 설치 공간");
  assert.equal(ultrasonicGroupChange(anchor, options[1], true), null);
});

test("뒷공간 원점과 방향을 변환하고, 구획 삭제 시 다른 공간의 좌표를 보내지 않는다", () => {
  const host = { ...cabinet, enclosure: { ...cabinet.enclosure, bodyLayout: "BACK_TO_BACK", rear: { doorCount: 1 } } };
  const slot = getEnclosureInteriorScanEntries(host).find((s) => s.side === "REAR");
  const position = scanSlotPositionToModel({ x: .2, y: .5, z: -.13 }, slot);
  const item = sensor({ position, ultrasonicArray: { spaceKey: slot.id } });
  const record = ultrasonicPlacement(item, host);
  close(record.position, [.2, .5, -.13]);
  close(record.channelAxis, [1, 0, 0]);
  close(resultPositionToModel(record, host), position.toArray());
  assert.equal(ultrasonicPlacement(item, cabinet), null);
  assert.equal(ultrasonicPlacement(sensor({ surfaceMount: { equipmentId: cabinet.id, surfaceId: "gone" } }), cabinet), null);
});

test("월드 배치와 설비 기준점 회전을 반영하고 기존 센서 및 복합 센서도 복원한다", () => {
  const host = { id: "cabinet", position: { x: 5, y: 1, z: 2 }, rotation: { y: Math.PI / 2 }, dimensions: { width: 2, height: 2, depth: 1 } };
  const item = sensor({ mountMode: "WORLD", position: { x: 5.2, y: 1.3, z: 2.4 } });
  const initial = ultrasonicPlacement(item, host);
  close(initial.position, [.6, .3, -.3]);
  close(resultPositionToModel(initial, host), [-.4, .3, .2]);
  host.metadata = { coordinateFrame: createEquipmentCoordinateFrame(host, [-.5, 0, .2], Math.PI / 2) };
  const placed = ultrasonicPlacement(item, host);
  close(placed.position, [0, .3, .1]);
  close(resultPositionToModel(placed, host), [-.4, .3, .2]);
  const mixed = sensor({ capabilities: ["ULTRASONIC", "THERMAL"] });
  const [saved] = serializeSensorPlacements({ roomScenes: { r: { equipment: [host] } } }, [mixed]);
  assert.deepEqual(saved.ultrasonicPlacement, calibrationPayload("p", host, mixed).ultrasonicPlacement);
  assert.equal(saved.ultrasonicArray.firstChannelSide, "LEFT");
  const restored = normalizeSensorBinding({ ...saved, capabilities: ["VISION"] });
  assert.equal(restored.ultrasonicArray, undefined);
  assert.equal(restored.ultrasonicPlacement, undefined);
});
