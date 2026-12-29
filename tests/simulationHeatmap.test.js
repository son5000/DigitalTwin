import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createSimulationSnapshot, createSimulationZones } from "../src/features/digitalTwin/editor/model/viewerSimulation.js";
import { bindMonitoringLayers } from "../src/features/digitalTwin/editor/three/monitoringLayers.js";
import { createSensorHeatmap } from "../src/features/digitalTwin/editor/three/sensorHeatmap.js";
import { ultrasonicHotspots } from "../src/features/portal/projects/ultrasonicSources.js";

const equipment = { id: "cabinet", dimensions: { width: 1, height: 2, depth: 1 } };
const now = Date.now();
const sensor = { id: "us", equipmentIds: [equipment.id], capabilities: ["ULTRASONIC"],
  heatmap: { radius: .1, palette: "EMBER", style: "RINGS", opacity: .45, falloff: 2 } };

function simulate(host, sensors) {
  const zones = createSimulationZones(host);
  return createSimulationSnapshot({ equipment: host, equipmentId: host.id, sensors, rois: [], zones,
    activeZoneIds: zones.map((zone) => zone.id), modelVersion: 1, measuredAt: new Date(now).toISOString(),
    sequence: 1, averageTemperature: 45, peakHz: 32000, levelDb: 68 }).hotspots;
}

test("server hotspot uses the equipment frame and sensor heatmap, then expires", () => {
  const frame = { id: "cabinet-frame", version: 1, origin: [.1, 0, 0], rotation: [0, 0, 0] };
  const host = { ...equipment, metadata: { coordinateFrame: frame } };
  const object = new THREE.Group();
  const point = { equipmentId: host.id, sensorId: "7", modelVersion: "geometry-a", representation: "ACTUAL",
    measuredAt: new Date(now).toISOString(), quality: "GOOD", staleAfterMs: 3000, coordinateFrame: frame,
    position: [.2, 1, .4], normal: [0, 0, 1] };
  const hotspots = ultrasonicHotspots(host.id, { hotspots: [point, { ...point, modelVersion: "geometry-b" }] });
  let time = now;
  const layer = bindMonitoringLayers({
    renderedEquipment: new Map([[host.id, { object, actual: new THREE.Group() }]]),
    getSensors: () => [{ ...sensor, serverSensorId: "7" }],
    getOptions: () => ({ equipmentId: host.id, equipment: host, model: { version: "geometry-a" }, now: time, hotspots }),
  });
  try {
    layer.update();
    assert.equal(object.children.length, 1);
    assert.ok(Math.abs(object.children[0].position.x - .3) < 1e-6);
    assert.equal(object.children[0].geometry.parameters.width, .2);
    time += 4000;
    layer.update();
    assert.equal(object.children.length, 0);
  } finally { layer.dispose(); }
});

test("simulation uses editor heatmap diameter and shader settings on both proxy and scan", () => {
  const sensors = [{ ...sensor, id: "other", equipmentIds: ["other"] }, { ...sensor, id: "vision", capabilities: ["VISION"] }, sensor];
  const hotspots = simulate(equipment, sensors);
  assert.deepEqual(hotspots.map((item) => item.bindingId), ["us", "us"]);
  const preview = createSensorHeatmap(sensor.heatmap, [0, 0, 0]);
  const object = new THREE.Group(), actual = new THREE.Group();
  const layer = bindMonitoringLayers({
    renderedEquipment: new Map([[equipment.id, { object, actual, proxy: new THREE.Group() }]]),
    getSensors: () => sensors,
    getOptions: () => ({ equipmentId: equipment.id, equipment, model: { version: 1 }, demo: true, now, hotspots }),
  });
  try {
    for (const visible of [false, true]) {
      actual.visible = visible;
      layer.update();
      assert.equal(object.children.length, 1);
      const [mesh] = object.children;
      assert.equal(mesh.geometry.parameters.width, .2);
      assert.equal(mesh.geometry.parameters.height, .2);
      assert.deepEqual(mesh.material.uniforms, preview.material.uniforms);
    }
  } finally {
    layer.dispose();
    preview.geometry.dispose();
    preview.material.dispose();
  }
});

test("simulation prefers the matching door or slot, then the closest ultrasonic sensor", () => {
  const cabinet = { ...equipment, enclosure: { enabled: true, doorCount: 2 } };
  const door = { ...sensor, surfaceMount: { equipmentId: cabinet.id, surfaceId: "door-0-inside" } };
  const slot = { ...sensor, id: "combined", capabilities: ["THERMAL", "ULTRASONIC"],
    scanSlotMount: { equipmentId: cabinet.id, side: "FRONT", index: 1, position: { x: .1, y: .2, z: 0 } } };
  const front = simulate(cabinet, [slot, door]).filter((item) => item.scanSlot.side === "FRONT");
  assert.deepEqual(front.map((item) => item.bindingId), ["us", "us", "combined", "combined"]);
  const near = { ...sensor, id: "near", mountMode: "EQUIPMENT", position: { x: 0, y: 1, z: 0 } };
  assert.equal(simulate(equipment, [sensor, near])[0].bindingId, "near");
  assert.equal(simulate(equipment, [])[0].bindingId, undefined);
});
