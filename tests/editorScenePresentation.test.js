import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createServer } from "vite";
import { fileURLToPath } from "node:url";
import { numericFieldPolicy } from "../src/features/digitalTwin/editor/components/numericFieldPrecision.js";
import { changeSceneOverlay, sceneOverlayVisible } from "../src/features/digitalTwin/editor/model/sceneOverlayVisibility.js";
import { normalizeSensorBinding, normalizeObservationPoint } from "../src/features/digitalTwin/editor/model/equipmentDetailModel.js";

test("equipment numeric fields align spinner minimum/step and typed values to two decimals", () => {
  const policy = numericFieldPolicy({ min: .001, step: .01, displayPrecision: 4, maxPrecision: 2 });
  assert.equal(policy.min, .01);
  assert.equal(policy.step, .01);
  assert.equal(policy.precision, 2);
  assert.equal(policy.round(1.123), 1.12);
  assert.equal(policy.round(-.126), -.13);
  assert.equal(numericFieldPolicy({ step: .001, maxPrecision: 2 }).step, .01);
  assert.equal(numericFieldPolicy({ min: .001, step: .001 }).round(1.123), 1.123);
  assert.equal(numericFieldPolicy({ displayPrecision: 0, step: 1, maxPrecision: 2 }).round(2.2), 2);
});

test("sensor and camera switches are independent and older combined viewer settings remain readable", () => {
  const changed = changeSceneOverlay({}, "SENSORS", false, true);
  assert.equal(sceneOverlayVisible(changed, "SENSORS", true), false);
  assert.equal(sceneOverlayVisible(changed, "CAMERAS", true), true);
  assert.equal(sceneOverlayVisible(changed, "OBSERVATIONS", true), true);
  assert.equal(sceneOverlayVisible({ SENSORS: { visible: true } }, "CAMERAS"), true);
  assert.equal(sceneOverlayVisible({}, "CAMERAS"), false);
});

test("hidden sensors release geometry while ROI markers remain available for alerts and selection", async () => {
  const server = await createServer({ configFile: false, envDir: false, optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } } });
  const originalDocument = globalThis.document;
  const context = new Proxy({ measureText: () => ({ width: 20 }) }, { get: (target, key) => target[key] ?? (() => {}) });
  globalThis.document = { createElement: () => ({ getContext: () => context }) };
  let layer;
  try {
    const { createSensorSceneLayer } = await server.ssrLoadModule("/src/features/digitalTwin/editor/three/sensorSceneLayer.js");
    const root = new THREE.Group(), host = new THREE.Group();
    const scan = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    host.add(scan); root.add(host);
    let scanDisposed = false, markerDisposed = false;
    scan.geometry.addEventListener("dispose", () => { scanDisposed = true; });
    layer = createSensorSceneLayer({ root, renderedEquipment: new Map([["equipment", { object: host, actual: scan, item: { id: "equipment" } }]]), origin: {} });
    const sensors = [normalizeSensorBinding({ id: "sensor", equipmentIds: ["equipment"], capabilities: ["ULTRASONIC"] }),
      normalizeSensorBinding({ id: "camera", equipmentIds: ["equipment"], capabilities: ["VISION"] })];
    const observationPoints = [normalizeObservationPoint({ id: "point", equipmentId: "equipment" })];
    const original = JSON.stringify({ sensors, observationPoints });
    layer.update({ sensors, observationPoints });
    assert.equal(layer.markers.size, 2); assert.equal(layer.pointMarkers.size, 1);
    layer.markers.get("sensor").traverse((child) => child.geometry?.addEventListener("dispose", () => { markerDisposed = true; }));
    const hidden = { SENSORS: { visible: false }, CAMERAS: { visible: false }, OBSERVATIONS: { visible: false } };
    layer.update({ sensors, observationPoints, displayLayers: { equipment: hidden } });
    layer.updateVisibility(null, undefined, { equipment: hidden });
    assert.equal(layer.markers.size, 0); assert.equal(layer.pointMarkers.size, 1);
    const pointMarker = layer.pointMarkers.get("point");
    assert.equal(pointMarker.visible, false);
    assert.deepEqual(host.children, [scan, pointMarker.parent]);
    assert.equal(markerDisposed, true); assert.equal(scanDisposed, false);
    layer.updateVisibility(null, undefined, { equipment: hidden }, "point");
    assert.equal(pointMarker.visible, true);
    pointMarker.userData.statusLevel = "WARNING";
    layer.updateVisibility(null, undefined, { equipment: hidden });
    assert.equal(pointMarker.visible, true);
    const thermal = normalizeSensorBinding({ id: "thermal", equipmentIds: ["equipment"], capabilities: ["THERMAL"], textureProjection: { enabled: true, kind: "THERMAL" } });
    for (const sensorsVisible of [true, false]) {
      layer.update({ sensors: [...sensors, thermal], displayLayers: { equipment: {
        SENSORS: { visible: sensorsVisible }, CAMERAS: { visible: !sensorsVisible },
      } } });
      assert.equal(layer.markers.has("sensor"), sensorsVisible);
      assert.equal(layer.markers.get("thermal").visible, sensorsVisible);
      assert.equal(layer.markers.has("camera"), !sensorsVisible);
    }
    layer.update({ sensors: [thermal], displayLayers: { equipment: hidden } });
    const thermalPose = layer.markers.get("thermal");
    assert.ok(thermalPose); // Hiding the camera model must not disable temperature projection.
    assert.equal(thermalPose.children.length, 0);
    assert.equal(thermalPose.visible, false);
    assert.equal(thermalPose.userData.overlayPoseOnly, true);
    layer.update({ sensors, observationPoints, displayLayers: { equipment: hidden }, viewSensorId: "camera" });
    assert.deepEqual([...layer.markers.keys()], ["camera"]); // Camera view remains usable while its model is hidden.
    layer.update({ sensors, observationPoints, displayLayers: { equipment: { ...hidden, CAMERAS: { visible: true } } } });
    assert.deepEqual([...layer.markers.keys()], ["camera"]);
    layer.update({ sensors, observationPoints });
    assert.equal(layer.markers.size, 2); assert.equal(layer.pointMarkers.size, 1);
    assert.equal(JSON.stringify({ sensors, observationPoints }), original);
    assert.equal(scanDisposed, false);
    scan.geometry.dispose(); scan.material.dispose();
  } finally { layer?.dispose(); globalThis.document = originalDocument; await server.close(); }
});
