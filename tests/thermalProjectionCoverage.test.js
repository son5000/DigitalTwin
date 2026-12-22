import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { simulationProjectionSensor, simulationTemperatureGrid } from "../src/features/digitalTwin/editor/model/viewerSimulation.js";

test("dense thermal receivers retain triangles and respect sensor FOV, rotation and moving occluders", async (t) => {
  const vite = await createServer({ configFile: false, envDir: false, server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] }, resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } } });
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(560001 * 3);
  positions.set([-2, -2, -2, 2, -2, -2, 0, 2, -2]);
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3)); geometry.setIndex([0, 1, 2]); geometry.computeVertexNormals();
  const receiver = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const host = new THREE.Group(), actual = new THREE.Group(), proxy = new THREE.Group(), marker = new THREE.Group();
  actual.add(receiver); host.add(actual, proxy, marker); marker.rotation.x = Math.PI / 2;
  const blocker = new THREE.Mesh(new THREE.PlaneGeometry(.5, .5), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  blocker.position.set(1, 0, -1); proxy.add(blocker);
  const now = Date.now(), registered = { id: "thermal", equipmentIds: ["E"], fieldOfView: 50, aspectRatio: 1, near: .1, far: 4, capabilities: ["THERMAL"] };
  const sensor = simulationProjectionSensor(registered, "E");
  assert.equal(registered.textureProjection, undefined);
  const options = { now, mode: "THERMAL", textures: [{ bindingId: "thermal", kind: "THERMAL", dataSource: "SIMULATION", measuredAt: new Date(now).toISOString(), quality: "GOOD", temperatureGrid: simulationTemperatureGrid(45, 0, 0) }] };
  let depthPasses = 0, depthNear = Infinity, disposed = false, layer, guide;
  geometry.addEventListener("dispose", () => { disposed = true; });
  const renderer = { getRenderTarget: () => null, getViewport: (v) => v.set(0, 0, 100, 100), getScissor: (v) => v.set(0, 0, 100, 100),
    getScissorTest: () => false, getClearColor: (c) => c.set(0), getClearAlpha: () => 1, setRenderTarget() {}, setViewport() {}, setScissor() {}, setScissorTest() {}, setClearColor() {}, clear() {},
    render(scene, camera) { scene.updateMatrixWorld(true); assert.equal(camera.fov, 50); assert.equal(camera.aspect, 1); depthNear = camera.near; depthPasses++; } };
  try {
    const { bindSensorProjectionLayer } = await vite.ssrLoadModule("/src/features/digitalTwin/editor/three/sensorProjectionLayer.js");
    const sensors = [sensor], markers = new Map([["thermal", marker]]);
    layer = bindSensorProjectionLayer({ renderer, renderedEquipment: new Map([["E", { object: host, actual, proxy, item: { id: "E" } }]]), markers, getOptions: () => options, getSensors: () => sensors });
    layer.update();
    const overlay = receiver.children.find((o) => o.userData.thermalProjection);
    assert.ok(overlay.isMesh); assert.equal(overlay.geometry, geometry); assert.equal(overlay.geometry.index.count, 3);
    const pick = (x = 0) => layer.pickObservationSurface("THERMAL", "E", new THREE.Raycaster(new THREE.Vector3(x, 0, 1), new THREE.Vector3(0, 0, -1)));
    assert.ok(pick()); assert.equal(pick(.95), null, "Outside the 50 degree sensor FOV");
    layer.update(); const cached = depthPasses;
    layer.update(); assert.equal(depthPasses, cached, "Unchanged scene reuses depth");
    blocker.position.x = 0; layer.update();
    assert.ok(depthPasses > cached, "Moving a nested blocker refreshes depth even with unchanged roots");
    assert.equal(pick()?.object, blocker, "The shelf receives the projection and blocks the surface behind it");
    blocker.position.x = 1; layer.update(); assert.ok(pick());
    receiver.position.z = 1.95; layer.update();
    assert.equal(pick(), null, "A surface before the configured start distance must not receive thermal pixels");
    const clip = new THREE.Vector3(0, 0, -.05).applyMatrix4(overlay.material.uniforms.projectorMatrix.value);
    assert.ok(clip.z < -1, "GPU projector matrix also excludes the close receiver");
    receiver.position.z = -3; layer.update(); assert.equal(pick(), null, "Past the configured end distance");
    receiver.position.z = 0; blocker.position.set(0, 0, -.05); layer.update();
    assert.ok(depthNear < .05, `Depth pass includes blockers before the measurement start distance (near=${depthNear})`);
    assert.equal(pick(), null, "A blocker before the start distance still hides a farther receiver");
    blocker.position.set(1, 0, -1); layer.update();
    const projector = overlay.material.uniforms.projectorMatrix.value.clone();
    options.textures = [{ ...options.textures[0], temperatureGrid: { width: 8, height: 1, values: Array(8).fill(30) } }];
    layer.update();
    assert.deepEqual(overlay.material.uniforms.projectorMatrix.value.elements, projector.elements, "Changing CSV dimensions must not expand the physical FOV");
    sensor.textureProjection = { ...sensor.textureProjection, zoom: 10, scaleX: 5, offsetX: .1 };
    layer.update(); assert.equal(pick(.95), null, "Image enlargement cannot extend beyond the physical FOV");
    marker.rotateOnWorldAxis(new THREE.Vector3(0, 1, 0), Math.PI); layer.update();
    assert.equal(pick(), null, "Surfaces behind the rotated sensor receive no image");
    marker.rotation.set(Math.PI / 2, 0, 0); host.scale.set(2, 1, .5); layer.update();
    const { createSensorFrustumLayer } = await vite.ssrLoadModule("/src/features/digitalTwin/editor/three/sensorFrustumLayer.js");
    guide = createSensorFrustumLayer({ renderer, renderedEquipment: new Map([["E", { object: host, actual, proxy, item: { id: "E" } }]]) });
    guide.addCameraFrustum(marker, sensor); guide.update([sensor]); host.updateMatrixWorld(true);
    const line = marker.children.find((o) => o.isLineSegments);
    assert.ok(line.visible);
    assert.deepEqual(line.material.uniforms.projectorMatrix.value.elements, overlay.material.uniforms.projectorMatrix.value.elements, "Guide and texture use identical camera projection");
    const vertices = line.geometry.attributes.position;
    for (let i = 0; i < vertices.count; i++) {
      const ndc = new THREE.Vector3().fromBufferAttribute(vertices, i).applyMatrix4(line.matrixWorld).applyMatrix4(projector.copy(overlay.material.uniforms.projectorMatrix.value));
      assert.ok(Math.abs(Math.abs(ndc.x) - 1) < 1e-5 && Math.abs(Math.abs(ndc.y) - 1) < 1e-5, "Guide edges coincide with FOV limits even under parent scaling");
    }
    const second = new THREE.Group();
    second.rotation.copy(marker.rotation); second.position.x = .2; host.add(second);
    sensors.push({ ...sensor, id: "second" }); markers.set("second", second);
    options.textures.push({ ...options.textures[0], bindingId: "second" });
    layer.update(); layer.update();
    const traversal = t.mock.method(receiver, "updateWorldMatrix");
    layer.update();
    assert.equal(traversal.mock.callCount(), 1, "Both cameras reuse one occluder check on an unchanged scan");
    const beforeMove = depthPasses;
    blocker.position.x += .1; layer.update();
    assert.equal(depthPasses, beforeMove + 2, "A moving door updates both cameras' individual depths");
    layer.dispose(); layer = null; assert.equal(disposed, false, "Overlay disposal must preserve the original scan");
  } finally { guide?.dispose(); layer?.dispose(); geometry.dispose(); receiver.material.dispose(); blocker.geometry.dispose(); blocker.material.dispose(); await vite.close(); }
});
