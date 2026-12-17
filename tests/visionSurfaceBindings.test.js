import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createServer } from "vite";
import { fileURLToPath } from "node:url";
import { normalizeSensorBinding } from "../src/features/digitalTwin/editor/model/equipmentDetailModel.js";
import { normalizeSensorProjection } from "../src/features/digitalTwin/editor/model/sensorImageTransform.js";
import { resolveImageSurface } from "../src/features/digitalTwin/editor/model/textureSurfaceMapping.js";
import { getSetupStepValidation } from "../src/features/digitalTwin/editor/model/equipmentSetup.js";
import { createEquipmentCoordinateFrame } from "../src/features/digitalTwin/editor/model/equipmentCoordinateFrame.js";
import { fetchProjectionFrames } from "../src/features/digitalTwin/editor/model/sensorFramePolling.js";
import { sensorProjectionFrame } from "../src/features/digitalTwin/editor/model/sensorProjection.js";
import { canShareVisionSource, visionProjectionSettings, usesVisionCamera } from "../src/features/digitalTwin/editor/model/visionSurfaceBinding.js";
import { sensorLookupChanges } from "../src/features/digitalTwin/editor/model/sensorLookup.js";
import { imagePointUv } from "../src/features/digitalTwin/editor/model/imageObservation.js";
import { encodeProjectZip, decodeProjectFile, projectBundleName } from "../src/features/portal/projects/projectBundleFiles.js";
import { readProjectArchive, writeProjectArchive } from "../src/features/portal/projects/projectArchive.js";

const equipment = { id: "E1", dimensions: { width: 2, height: 2, depth: 1 }, metadata: {} };
equipment.metadata.coordinateFrame = createEquipmentCoordinateFrame(equipment, { x: 0, y: 0, z: 0 }, 0);
const imageConnection = (id, projection = {}) => normalizeSensorBinding({ id, name: id, equipmentIds: [equipment.id],
  placementMode: "IMAGE_ONLY", capabilities: ["VISION"], serialNumber: "VISION-01", serverSensorId: "device-01",
  textureProjection: normalizeSensorProjection({ enabled: true, kind: "VISION", equipmentId: equipment.id, target: "ACTUAL", ...projection }) });

test("server vision uses a hidden camera pose, depth and FOV, then switches to a picked surface", async () => {
  const server = await createServer({ configFile: false, envDir: false, server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] }, resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } } });
  const host = new THREE.Group(), scan = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 2.6), new THREE.MeshBasicMaterial());
  const blocker = new THREE.Mesh(new THREE.PlaneGeometry(.4, .4), new THREE.MeshBasicMaterial());
  scan.position.set(0, 1, 0); blocker.position.set(1, 1, 1); host.add(scan, blocker);
  const renderedEquipment = new Map([["E1", { object: host, actual: scan, proxy: blocker, item: equipment }]]);
  const originalLoad = THREE.TextureLoader.prototype.load;
  let markers, layer;
  try {
    const { createSensorSceneLayer } = await server.ssrLoadModule("/src/features/digitalTwin/editor/three/sensorSceneLayer.js");
    const { bindSensorProjectionLayer } = await server.ssrLoadModule("/src/features/digitalTwin/editor/three/sensorProjectionLayer.js");
    const local = { id: "cam", capabilities: ["VISION"], equipmentIds: ["E1"], fieldOfView: 40, aspectRatio: 1,
      near: .1, far: 3, position: { x: 0, y: 1, z: 2 }, rotation: { x: Math.PI / 2, y: 0, z: 0 } };
    const camera = { ...local, ...sensorLookupChanges({ id: "29", serialNumber: "SDK:cam" }, local, "E1") };
    assert.equal(usesVisionCamera(camera), true);
    assert.equal(usesVisionCamera({ ...camera, placementMode: "IMAGE_ONLY" }), false);
    const now = Date.now(), url = "https://example.com/frame.jpg";
    const options = { now, textures: [{ sensorId: "29", kind: "VISION", quality: "GOOD", measuredAt: new Date(now).toISOString(), url }] };
    THREE.TextureLoader.prototype.load = (src, accept) => { assert.equal(src, url); accept(new THREE.Texture()); };
    markers = createSensorSceneLayer({ root: host, renderedEquipment, origin: {}, defaultOverlayVisible: false });
    markers.update({ sensors: [camera] });
    const marker = markers.markers.get("cam");
    assert.equal(marker.visible, false);
    const renderer = { getRenderTarget: () => null, getViewport: v => v, getScissor: v => v, getScissorTest: () => false,
      getClearColor: c => c, getClearAlpha: () => 1, setRenderTarget() {}, setViewport() {}, setScissor() {},
      setScissorTest() {}, setClearColor() {}, clear() {}, render(scene) { scene.updateMatrixWorld(true); } };
    layer = bindSensorProjectionLayer({ renderer, renderedEquipment, markers: markers.markers, getOptions: () => options, getSensors: () => [camera] });
    const pick = (x = 0) => layer.pickObservationSurface("VISION", "E1", new THREE.Raycaster(new THREE.Vector3(x, 1, 3), new THREE.Vector3(0, 0, -1)));
    layer.update();
    assert.equal(pick().object, scan);
    assert.equal(pick(1.2), null);
    assert.equal(scan.children[0].userData.thermalProjection, false);
    camera.textureProjection = { ...camera.textureProjection, target: "ACTUAL" };
    assert.equal(pick(.6).object, scan);
    blocker.position.x = .3;
    layer.update();
    assert.equal(pick(.6), null, "The camera ray is blocked even though the viewer ray misses the door");
    blocker.position.x = 1;
    marker.rotation.set(-Math.PI / 2, 0, 0);
    layer.update();
    assert.equal(pick(), null);
    assert.equal(layer.isVisible("cam"), false);
    camera.textureProjection = visionProjectionSettings(camera, "E1", "SURFACE", "ACTUAL");
    options.mode = "MODEL"; options.continuousVision = true;
    layer.update();
    assert.equal(pick().object, scan);
    options.now += 61000;
    layer.update();
    assert.equal(layer.isVisible("cam"), false);
  } finally {
    layer?.dispose(); markers?.dispose(); THREE.TextureLoader.prototype.load = originalLoad;
    for (const mesh of [scan, blocker]) { mesh.geometry.dispose(); mesh.material.dispose(); }
    await server.close();
  }
});

test("image-only connections need identity but no pose, optics or physical calibration", () => {
  const sensor = imageConnection("image");
  delete sensor.position; delete sensor.rotation; delete sensor.fieldOfView;
  assert.equal(getSetupStepValidation("SENSOR", { equipment, sensors: [sensor] }), null);
  assert.equal(getSetupStepValidation("SENSOR", { equipment, sensors: [{ ...sensor, serverSensorId: null }] }).target, "sensor-lookup");
  assert.equal(getSetupStepValidation("SENSOR", { equipment, sensors: [{ ...sensor, placementMode: "PLACED" }] }).target, "sensor-mount");
  assert.equal(canShareVisionSource(sensor, imageConnection("second"), "E1"), true);
  assert.equal(canShareVisionSource(sensor, { ...imageConnection("other"), equipmentIds: ["E2"] }, "E1"), false);
  assert.equal(canShareVisionSource({ ...sensor, placementMode: "PLACED" }, { ...sensor, placementMode: "PLACED" }, "E1"), false);
});

test("partial regions map the whole image into the chosen face rectangle and keep ROI coordinates aligned", () => {
  const full = resolveImageSurface(equipment, imageConnection("full").textureProjection);
  const sensor = imageConnection("partial", { targetRegion: { x: .25, y: .25, width: .5, height: .5 } });
  const partial = resolveImageSurface(equipment, sensor.textureProjection);
  assert.deepEqual(full.origin, [-1, 0, .5]);
  assert.deepEqual(partial.origin, [-.5, .5, .5]);
  assert.equal(partial.width, 1); assert.equal(partial.height, 1);
  assert.deepEqual(imagePointUv({ x: 0, y: 1, z: .5 }, equipment, sensor), [.5, .5]);
  assert.equal(imagePointUv({ x: -.75, y: 1, z: .5 }, equipment, sensor), null);
  assert.deepEqual(resolveImageSurface(equipment, { ...sensor.textureProjection, kind: "THERMAL" }), full);
});

test("shared cameras fetch once per cycle without changing source timestamp or freshness", async () => {
  let calls = 0;
  const measuredAt = new Date().toISOString();
  const frames = await fetchProjectionFrames([["one", "device-01", "VISION", null], ["two", "device-01", "VISION", null]], {
    getFrame: async () => { calls++; return { url: "https://example.com/frame.jpg", measuredAt, quality: "GOOD" }; },
  });
  assert.equal(calls, 1); assert.deepEqual(frames.map((frame) => frame.bindingId), ["one", "two"]);
  assert.equal(sensorProjectionFrame(imageConnection("two"), frames, Date.parse(measuredAt)).measuredAt, measuredAt);
  assert.equal(sensorProjectionFrame(imageConnection("two"), frames, Date.parse(measuredAt) + 3600000), null);
  const failed = await fetchProjectionFrames([["one", "device-01", "VISION", null], ["two", "device-01", "VISION", null]], {
    getFrame: async () => { throw new Error("offline"); },
  });
  assert.ok(failed.every((frame) => frame.quality === "ERROR" && !frame.url));
});

test("named ZIP folders round trip surface settings, legacy ZIPs still load, and ambiguous roots fail", async () => {
  const sensors = [imageConnection("one"), imageConnection("two", { targetRegion: { x: .1, y: .2, width: .3, height: .4 }, layerOrder: 7 })];
  const source = { format: "digital-twin-project", project: { id: "P1", layout: { name: "전기 설비", sensorBindings: sensors } },
    assets: { equipment: [{ id: "A1", files: [{ name: "sample.ply", blob: new Blob(["original bytes"]) }] }] } };
  for (const folderName of ["", projectBundleName(source.project)]) {
    const zip = await encodeProjectZip(source, () => {}, { folderName });
    const archive = await readProjectArchive(zip);
    assert.ok(archive.entries.has(`${folderName ? folderName + "/" : ""}project.json`));
    const restored = await decodeProjectFile(zip, () => {});
    assert.deepEqual(restored.project.layout.sensorBindings, sensors);
    assert.equal(await restored.assets.equipment[0].files[0].blob.text(), "original bytes");
  }
  assert.equal(projectBundleName({ layout: { name: "전기/설비:1" } }), "전기_설비_1");
  const ambiguous = await writeProjectArchive(["one/project.json", "two/project.json"].map((path) => ({ path, blob: new Blob(["{}"] ) })));
  await assert.rejects(decodeProjectFile(ambiguous, () => {}), /하나만/);
});

test("multiple vision layers render and pick without any camera marker; region and priority survive reload", async () => {
  const server = await createServer({ configFile: false, envDir: false, server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] }, resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } } });
  const load = THREE.TextureLoader.prototype.load;
  const host = new THREE.Group(), scan = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 1), new THREE.MeshBasicMaterial());
  scan.position.y = 1; host.add(scan);
  const renderedEquipment = new Map([["E1", { object: host, actual: scan, item: equipment }]]);
  let projection, markers;
  try {
    const { createSensorSceneLayer } = await server.ssrLoadModule("/src/features/digitalTwin/editor/three/sensorSceneLayer.js");
    const { bindSensorProjectionLayer } = await server.ssrLoadModule("/src/features/digitalTwin/editor/three/sensorProjectionLayer.js");
    const { serializeLayout } = await server.ssrLoadModule("/src/features/digitalTwin/editor/api/layoutRepository.js");
    const original = [imageConnection("whole", { layerOrder: 1 }), imageConnection("area", { layerOrder: 8, targetRegion: { x: .25, y: .25, width: .5, height: .5 } })];
    const saved = serializeLayout({ name: "test", siteEnvironment: { width: 10, depth: 10 }, sensorBindings: original });
    const sensors = JSON.parse(JSON.stringify(saved)).observationConfig.sensorBindings.map(normalizeSensorBinding);
    assert.deepEqual(sensors, original);
    markers = createSensorSceneLayer({ root: host, renderedEquipment, origin: {} });
    markers.update({ sensors }); assert.equal(markers.markers.size, 0); assert.equal(host.children.length, 1);
    THREE.TextureLoader.prototype.load = (url, accept) => { accept(new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)); };
    const now = Date.now();
    projection = bindSensorProjectionLayer({ renderer: {}, renderedEquipment, markers: markers.markers, getSensors: () => sensors,
      getOptions: () => ({ now, continuousVision: true, textures: sensors.map((sensor) => ({ bindingId: sensor.id, kind: "VISION", measuredAt: new Date(now).toISOString(), quality: "GOOD", url: "https://example.com/live.jpg" })) }) });
    projection.update();
    assert.ok(projection.isVisible("whole")); assert.ok(projection.isVisible("area"));
    const ray = (x) => new THREE.Raycaster(new THREE.Vector3(x, 1, 3), new THREE.Vector3(0, 0, -1));
    assert.equal(projection.pickObservationSurface("VISION", "E1", ray(0)).sensor.id, "area");
    assert.equal(projection.pickObservationSurface("VISION", "E1", ray(-.75)).sensor.id, "whole");
    assert.deepEqual(projection.pickObservationSurface("VISION", "E1", ray(0)).sourceUv, [.5, .5]);
    assert.equal(markers.markers.size, 0);
  } finally {
    projection?.dispose(); markers?.dispose(); scan.geometry.dispose(); scan.material.dispose();
    THREE.TextureLoader.prototype.load = load; await server.close();
  }
});
