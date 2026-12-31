import test from "node:test";
import assert from "node:assert/strict";
import { enclosureSpace } from "../src/features/digitalTwin/editor/model/enclosureSpace.js";
import { sensorReference } from "../src/features/digitalTwin/editor/model/sensorReference.js";
import { sensorsInSpace } from "../src/features/digitalTwin/editor/model/ultrasonicPlacement.js";
import { ultrasonicSensorIdsAtPosition } from "../src/features/digitalTwin/editor/model/ultrasonicListeningTarget.js";

const cabinet = { id: "cab", enclosure: { enabled: true, width: 1, depth: 1, height: 2,
  thickness: .02, bodyLayout: "BACK_TO_BACK", doorCount: 1, rear: { doorCount: 1 } } };
const sensor = (id, z, changes) => ({ id, serverSensorId: id, equipmentIds: ["cab"], mountMode: "EQUIPMENT",
  capabilities: ["ULTRASONIC"], position: { x: 0, y: .8, z }, ...changes });
const region = (z) => ({ equipmentId: "cab", geometryType: "PLANE", localPosition: { x: 0, y: 1, z },
  virtualCameraRegion: { vertices: [[-.1, 1.1, z], [.1, 1.1, z], [.1, .9, z], [-.1, .9, z]] } });
const sensors = [sensor("front", .2), sensor("rear", -.2), sensor("outside", .7),
  sensor("thermal", .3, { capabilities: ["THERMAL"] }), sensor("image", .2, { placementMode: "IMAGE_ONLY" }),
  sensor("other", .2, { equipmentIds: ["another"] }), sensor("trial", .25, { dataSource: "SYNTHETIC" })];

test("앞뒤 분리 캐비넷의 영역별 배치 목록과 실제 청취 대상은 설비·공간·센서 종류를 구분한다", () => {
  for (const [z, key, members, audio] of [
    [.1, "INTERIOR:FRONT:0", ["front", "thermal", "trial"], ["front"]],
    [-.1, "INTERIOR:REAR:0", ["rear"], ["rear"]],
    [.5, "EXTERIOR", ["outside"], ["outside"]],
  ]) {
    const point = region(z);
    const space = enclosureSpace(cabinet, point);
    assert.equal(space.physicalKey, key);
    assert.deepEqual(sensorsInSpace(sensors, cabinet, space).map((s) => s.id), members);
    assert.deepEqual(ultrasonicSensorIdsAtPosition(sensors, cabinet, "cab", point), audio);
  }
});

test("중심이 앞쪽이어도 경계에 걸치거나 투영 좌표가 없으면 청취 대상을 정하지 않는다", () => {
  const point = region(.1);
  point.virtualCameraRegion.vertices[1][2] = -.1;
  assert.equal(enclosureSpace(cabinet, point).kind, "BOUNDARY");
  assert.deepEqual(ultrasonicSensorIdsAtPosition(sensors, cabinet, "cab", point), []);
  assert.equal(enclosureSpace(cabinet, { geometryType: "SPHERE", localPosition: point.localPosition, radius: .12 }).kind, "BOUNDARY");
  delete point.virtualCameraRegion.vertices;
  assert.equal(enclosureSpace(cabinet, point).kind, "UNRESOLVED");
  assert.deepEqual(ultrasonicSensorIdsAtPosition(sensors, cabinet, "cab", point), []);
});

test("열린 문 안쪽과 바깥쪽을 구분하고 공용 공간에서는 앞뒤 센서를 함께 확인한다", () => {
  const mount = (face) => sensor(face, 0, { surfaceMount: { equipmentId: "cab", surfaceId: face, u: .4, v: .9, offset: .03 } });
  for (const bodyLayout of ["SINGLE", "BACK_TO_BACK"]) {
    const opened = { ...cabinet, enclosure: { ...cabinet.enclosure, bodyLayout, doors: [{ open: true, angle: 110 }] } };
    assert.equal(sensorReference(mount("door-0-inside"), opened).space.physicalKey, "INTERIOR:FRONT:0");
    assert.equal(sensorReference(mount("door-0-outside"), opened).space.kind, "EXTERIOR");
    const audio = ultrasonicSensorIdsAtPosition(sensors, opened, "cab", region(.2));
    assert.deepEqual(audio, bodyLayout === "SINGLE" ? ["front", "rear"] : ["front"]);
  }
});
