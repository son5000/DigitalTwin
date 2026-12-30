import test from "node:test";
import assert from "node:assert/strict";
import { Group } from "three";
import { ultrasonicSources } from "../src/features/portal/projects/ultrasonicSources.js";
import { viewerUltrasonicHotspots } from "../src/features/digitalTwin/editor/model/ultrasonicDirection.js";
import { createEquipmentCoordinateFrame, resultPositionToModel } from "../src/features/digitalTwin/editor/model/equipmentCoordinateFrame.js";
import { bindMonitoringLayers } from "../src/features/digitalTwin/editor/three/monitoringLayers.js";

const now = Date.now();
const equipment = { id: "box", enclosure: { enabled: true, width: 1, height: 2, depth: 2,
  thickness: .02, doorCount: 1, rear: { doorCount: 1 }, bodyLayout: "BACK_TO_BACK" } };
function array(id, firstChannelSide, patch = {}) {
  return { id, serverSensorId: id, equipmentIds: ["box"], capabilities: ["ULTRASONIC"], mountMode: "EQUIPMENT",
    position: { x: 0, y: 1, z: .92 }, rotation: { x: Math.PI / 2, y: 0, z: 0 },
    ultrasonicArray: { orientation: ["LEFT", "RIGHT"].includes(firstChannelSide) ? "HORIZONTAL" : "VERTICAL",
      firstChannelSide }, ...patch };
}
function sample(sensor_id, angle, patch = {}) {
  return { sensor_id, time: new Date(now).toISOString(), angle, angleMeaning: "SOURCE_DOA",
    quality: "GOOD", level_db: -75, unit: "dBFS", ...patch };
}
function locate(bindings, observations, host = equipment, hotspots = []) {
  const slots = bindings.map(({ id }) => ({ sensor_id: id, sensor_type: "ULTRASONIC", slot_id: id, status: "ONLINE" }));
  const audioSources = ultrasonicSources("box", "cab", [{ slots, observations }], bindings);
  return viewerUltrasonicHotspots({ simulated: true, audioSources, hotspots }, host, bindings, "v1", now);
}
const actual = (items) => items.filter((item) => item.representation === "ACTUAL");
const point = (items, host = equipment) => resultPositionToModel(actual(items)[0], host);

test("각도 없는 FFT, 유효하지 않은 방향, 오래된 신호와 시험 데이터는 추정에서 제외한다", () => {
  for (const patch of [{ angle: undefined }, { angleMeaning: "UNKNOWN" },
    { angle: null }, { angle: 120 }, { angleUnit: "rad" }, { synthetic: true }, { quality: "HELD" },
    { time: new Date(now - 30000).toISOString() }]) {
    assert.deepEqual(locate([array("7", "LEFT")], [sample("7", 20, patch)]), []);
  }
});

test("가로 스캔은 -45°부터 +45°까지 공간의 양 끝에 맞추고 0°는 중앙에 표시한다", () => {
  const row = sample("7", 0, { angleMeaning: "SCAN_OR_CONFIGURED_DIRECTION_NOT_SOURCE_DOA" });
  const sensors = [array("7", "LEFT", { position: { x: .1, y: 1.4, z: .94 } })];
  const result = locate(sensors, [row]);
  assert.equal(result[0].directionEstimate, true);
  const [x, y, z] = point(result);
  assert.ok(Math.abs(x) < 1e-8 && Math.abs(y - 1.25) < 1e-8 && z > .01 && z <= .94);
  const [left, , right] = result[0].clipBounds;
  for (const angle of [-90, -45, -22.5, 0, 22.5, 45, 90]) {
    const [px] = point(locate(sensors, [{ ...row, angle }]));
    const ratio = Math.max(0, Math.min(1, .5 + angle / 90));
    assert.ok(Math.abs(px - (left + (right - left) * ratio)) < 1e-8);
  }
});

test("한 프레임의 복수 각도는 방향별로 하나씩 표시하고 이전 프레임과 중복값은 제외한다", () => {
  const sensors = [array("7", "RIGHT")];
  const old = sample("7", 48, { time: new Date(now - 500).toISOString() });
  for (const rows of [
    [sample("7", [-30, 0, 30, 0, null, 120])],
    [sample("7", 0, { angles: [{ angle: -30 }, { angle: 0 }, { angle: 30 }] })],
    [-30, 0, 30].map((angle) => sample("7", angle)),
  ]) {
    const items = locate(sensors, [old, ...rows, old]);
    const xs = actual(items).map((item) => resultPositionToModel(item, equipment)[0]);
    assert.equal(xs.length, 3);
    assert.ok(xs[0] < 0 && xs[1] === 0 && xs[2] > 0);
    const object = new Group();
    const layer = bindMonitoringLayers({ renderedEquipment: new Map([["box", { object, actual: new Group() }]]),
      getSensors: () => sensors, getOptions: () => ({ equipmentId: "box", equipment, model: { version: "v1" }, now, hotspots: items }) });
    try {
      layer.update();
      assert.equal(object.children.length, 3);
    } finally { layer.dispose(); }
  }
  const ambiguous = locate([...sensors, array("8", "BOTTOM")], [sample("7", [-30, 30]), sample("8", 10)]);
  assert.equal(actual(ambiguous).length, 3);
  assert.ok(ambiguous.every((item) => item.contributingSensorIds.length === 1));
});

test("가로·세로 1번 방향을 뒤집으면 해당 축만 반전되고 극단 각도도 공간 내에 남는다", () => {
  for (const [side, axis, sign] of [["LEFT", 0, -1], ["RIGHT", 0, 1], ["TOP", 1, -1], ["BOTTOM", 1, 1]]) {
    for (const angle of [-90, -85, 25, 90]) {
      const items = locate([array("7", side)], [sample("7", angle)]);
      const pos = point(items);
      const [left, bottom, right, top] = items[0].clipBounds;
      assert.equal(Math.sign(pos[axis] - axis), sign * Math.sign(angle));
      assert.ok(Math.abs(Math.abs(pos[1 - axis] - (1 - axis)) - .15) < 1e-8);
      assert.ok(pos[0] >= left - 1e-8 && pos[0] <= right + 1e-8 && pos[1] >= bottom - 1e-8 && pos[1] <= top + 1e-8 && pos[2] > .01 && pos[2] < .98);
    }
  }
});

test("같은 공간의 수평·수직 방향은 서로 다른 기준점에서도 대각선으로 합쳐진다", () => {
  const host = { ...equipment, metadata: { coordinateFrame: createEquipmentCoordinateFrame(equipment, [1, 0, 2], .5) } };
  const sensors = [array("7", "RIGHT", { referenceKey: "EQUIPMENT", position: { x: -.05, y: 1.2, z: .92 } }),
    array("8", "BOTTOM", { position: { x: -.2, y: 1.05, z: .9 } })];
  const events = [sample("7", 20), sample("8", 15)];
  const items = locate(sensors, events, host);
  assert.equal(actual(items).length, 1);
  const [x, y, z] = point(items, host);
  assert.ok(x > 0 && y > 1 && z > .01 && z < .98);
  assert.ok(Math.abs(x + .05 - (.92 - z) * Math.tan(20 * Math.PI / 180)) < .001);
  assert.ok(Math.abs(y - 1.05 - (.9 - z) * Math.tan(15 * Math.PI / 180)) < .001);
  const object = new Group();
  const layer = bindMonitoringLayers({ renderedEquipment: new Map([["box", { object, actual: new Group(), proxy: new Group() }]]),
    getSensors: () => sensors, getOptions: () => ({ equipmentId: "box", equipment: host, model: { version: "v1" }, now, hotspots: items }) });
  try {
    layer.update();
    assert.equal(object.children.length, 1);
    assert.equal(object.children[0].userData.directionEstimate, true);
    assert.ok(Math.abs(object.children[0].position.x - x) < 1e-6);
  } finally { layer.dispose(); }
});

test("분리된 앞뒤 공간, 그룹, 측정 시각이 다른 센서를 섞지 않고 실측 위치를 우선한다", () => {
  const a = array("7", "RIGHT"), b = array("8", "TOP");
  const events = [sample("7", 10), sample("8", -15)];
  const rear = { ...b, position: { x: 0, y: 1, z: -.92 }, rotation: { x: -Math.PI / 2, y: 0, z: 0 } };
  const points = actual(locate([a, rear], events)).map((item) => resultPositionToModel(item, equipment));
  assert.equal(points.length, 2);
  assert.ok(points[0][2] > .01 && points[1][2] < -.01);
  assert.equal(actual(locate([a, { ...b, ultrasonicArray: { ...b.ultrasonicArray, groupName: "B" } }], events)).length, 2);
  const old = sample("8", -15, { time: new Date(now - 4000).toISOString() });
  assert.deepEqual(actual(locate([a, b], [events[0], old]))[0].contributingSensorIds, ["7"]);
  const measured = { equipmentId: "box", representation: "ACTUAL", position: [.1, 1, .3], modelVersion: "v1",
    measuredAt: events[0].time, sensorId: "7", quality: "GOOD" };
  assert.deepEqual(actual(locate([a, b], events, equipment, [measured])), [measured]);
});
