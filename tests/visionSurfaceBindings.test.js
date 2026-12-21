import test from "node:test";
import { setImmediate } from "node:timers/promises";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createServer } from "vite";
import { fileURLToPath } from "node:url";
import { normalizeSensorBinding } from "../src/features/digitalTwin/editor/model/equipmentDetailModel.js";
import { normalizeSensorProjection, sensorImageTransform, VISION_SAMPLE_URL } from "../src/features/digitalTwin/editor/model/sensorImageTransform.js";
import { cameraPlacementChanges, capabilityChanges, connectionChanges, connectionFor, connectionModeChanges, connectionRows } from "../src/features/digitalTwin/editor/model/sensorConnections.js";
import { collectAssetReferences } from "../src/features/portal/projects/projectAssetRestore.js";
import { imageProcessingPayload } from "../src/features/digitalTwin/editor/model/monitoringContract.js";
import { imageSurfaceMatrix, resolveImageSurface } from "../src/features/digitalTwin/editor/model/textureSurfaceMapping.js";
import { getSetupStepValidation } from "../src/features/digitalTwin/editor/model/equipmentSetup.js";
import { createEquipmentCoordinateFrame } from "../src/features/digitalTwin/editor/model/equipmentCoordinateFrame.js";
import { fetchProjectionFrames } from "../src/features/digitalTwin/editor/model/sensorFramePolling.js";
import { createEditorSnapshots, snapshotUrl } from "../src/features/digitalTwin/editor/model/editorVisionSnapshots.js";
import { sensorProjectionFrame } from "../src/features/digitalTwin/editor/model/sensorProjection.js";
import { canShareVisionSource, visionProjectionSettings, usesVisionCamera } from "../src/features/digitalTwin/editor/model/visionSurfaceBinding.js";
import { sensorLookupChanges } from "../src/features/digitalTwin/editor/model/sensorLookup.js";
import { imagePointUv } from "../src/features/digitalTwin/editor/model/imageObservation.js";
import { boundQuad, cutoutFromCrop, moveRegionCorner, placeCutout, sourceCorners } from "../src/features/digitalTwin/editor/model/visionCutout.js";
import { UNIT_QUAD } from "../src/features/digitalTwin/editor/model/imageHomography.js";
import { encodeProjectZip, decodeProjectFile, projectBundleName } from "../src/features/portal/projects/projectBundleFiles.js";
import { readProjectArchive, writeProjectArchive } from "../src/features/portal/projects/projectArchive.js";

const equipment = { id: "E1", dimensions: { width: 2, height: 2, depth: 1 }, metadata: {} };
equipment.metadata.coordinateFrame = createEquipmentCoordinateFrame(equipment, { x: 0, y: 0, z: 0 }, 0);
const imageConnection = (id, projection = {}) => normalizeSensorBinding({ id, name: id, equipmentIds: [equipment.id],
  placementMode: "IMAGE_ONLY", capabilities: ["VISION"], serialNumber: "VISION-01", serverSensorId: "device-01",
  textureProjection: normalizeSensorProjection({ enabled: true, kind: "VISION", equipmentId: equipment.id, target: "ACTUAL", ...projection }) });

test("editor pins one image per server camera across edits, retries only on demand and releases old images", async (t) => {
  const calls = [];
  const cache = createEditorSnapshots(async (id) => {
    calls.push(id);
    if (calls.length === 3) throw new Error("offline");
    return { frame: { sensorId: id, url: "/latest.jpg", kind: "VISION" }, blob: new Blob([String(calls.length)]) };
  });
  t.after(cache.dispose);
  cache.sync(["a", "b"], ["a", "a"]);
  await setImmediate();
  const first = cache.getSnapshot().get("a");
  cache.sync(["a", "b"], []);
  cache.sync(["a", "b"], ["a", "b"]);
  await setImmediate();
  assert.deepEqual(calls, ["a", "b"]);
  assert.equal(cache.getSnapshot().get("a"), first);
  await Promise.all([cache.refresh("a"), cache.refresh("a")]);
  cache.sync(["a", "b"], ["a"]);
  assert.equal(calls.length, 3);
  assert.ok(cache.getSnapshot().get("a").error);
  assert.equal(await (await fetch(cache.getSnapshot().get("a")[snapshotUrl])).text(), "1");
  await cache.refresh("a");
  const latest = cache.getSnapshot().get("a");
  assert.equal(await (await fetch(latest[snapshotUrl])).text(), "4");
  assert.equal(JSON.stringify(latest).includes("blob:"), false);
  await assert.rejects(fetch(first[snapshotUrl]));
  cache.sync(["b"], ["b"]);
  await assert.rejects(fetch(latest[snapshotUrl]));
  assert.deepEqual(calls, ["a", "b", "a", "a"]);
});

test("editor ignores disconnected requests and keeps a failed initial lookup idle", async (t) => {
  let resolveOld, attempts = 0;
  const cache = createEditorSnapshots(async () => {
    attempts++;
    if (attempts === 1) return new Promise((resolve) => { resolveOld = resolve; });
    throw new Error("offline");
  });
  t.after(cache.dispose);
  cache.sync(["a"], ["a"]);
  cache.sync([], []);
  cache.sync(["a"], ["a"]);
  resolveOld({ frame: { sensorId: "a" }, blob: new Blob() });
  await setImmediate();
  cache.sync(["a"], ["a"]);
  assert.equal(attempts, 2);
  assert.ok(cache.getSnapshot().get("a").error);
  assert.equal(cache.getSnapshot().get("a")[snapshotUrl], undefined);
});

test("server cameras respect FOV and surface selection and refresh thermal JPEGs on the scan", async () => {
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
    const { snapshotUrl: editorUrl } = await server.ssrLoadModule("/src/features/digitalTwin/editor/model/editorVisionSnapshots.js");
    const loaded = [];
    THREE.TextureLoader.prototype.load = (src, accept) => { loaded.push(src); accept(new THREE.Texture()); };
    options.textures = [{ ...options.textures[0], bindingId: "cam", [editorUrl]: "blob:first" }];
    layer.update();
    options.now += 600000;
    layer.update();
    assert.equal(layer.isVisible("cam"), true);
    assert.equal(pick().frame[editorUrl], "blob:first");
    options.textures = [{ ...options.textures[0], [editorUrl]: "blob:next" }];
    layer.update();
    assert.deepEqual(loaded, ["blob:first", "blob:next"]);
    options.textures = JSON.parse(JSON.stringify(options.textures));
    layer.update();
    assert.equal(layer.isVisible("cam"), false);

    const thermal = { ...local, id: "thermal", capabilities: ["THERMAL"], serverSensorId: "5", dataSource: "SERVER",
      textureProjection: { enabled: true, kind: "THERMAL", equipmentId: "E1" } };
    markers.update({ sensors: [thermal] });
    layer.dispose();
    layer = bindSensorProjectionLayer({ renderer, renderedEquipment, markers: markers.markers, getOptions: () => options, getSensors: () => [thermal] });
    options.mode = "THERMAL";
    let previous;
    for (const file of ["first.jpg", "second.jpg"]) {
      options.now += 2000;
      const url = "https://example.com/" + file;
      options.textures = [{ sensorId: "5", kind: "THERMAL", quality: "GOOD", measuredAt: new Date(options.now).toISOString(), url }];
      layer.update();
      assert.equal(loaded.at(-1), url);
      assert.equal(layer.isVisible("thermal"), true);
      const overlay = scan.children.find((child) => child.userData.thermalProjection);
      assert.ok(overlay?.visible);
      const texture = overlay.material.uniforms.imageMap.value;
      assert.ok(texture?.isTexture);
      assert.notEqual(texture, previous);
      previous = texture;
    }
  } finally {
    layer?.dispose(); markers?.dispose(); THREE.TextureLoader.prototype.load = originalLoad;
    for (const mesh of [scan, blocker]) { mesh.geometry.dispose(); mesh.material.dispose(); }
    await server.close();
  }
});

test("a placed camera can switch to a still image without a server identity or a world pose", () => {
  const camera = normalizeSensorBinding({ id: "cam", equipmentIds: ["E1"], name: "cam", capabilities: ["VISION"] });
  const sensor = { ...camera, ...cameraPlacementChanges(camera, equipment, true) };
  const validate = (item) => getSetupStepValidation("SENSOR", { equipment, sensors: [item] });
  assert.equal(validate(sensor).target, "sensor-serial");
  assert.equal(validate({ ...sensor, projectionSample: { enabled: true, url: VISION_SAMPLE_URL } }), null);
  const still = { ...sensor, projectionSample: { enabled: true, textureAssetId: "photo" } };
  assert.equal(validate(still), null);
  assert.deepEqual([...collectAssetReferences({ sensorBindings: [still] }).textureIds], ["photo"]);
  const upload = { bindingId: sensor.id, textureAssetId: "photo", dataSource: "UPLOAD", sample: true, url: "blob:preview" };
  assert.equal(sensorProjectionFrame(still, [{ ...upload, textureAssetId: "other" }]), null);
  assert.equal(sensorProjectionFrame(still, [upload]), upload);
  const { source } = sensorImageTransform({ ...still, frameUrl: upload.url });
  assert.equal(source.type, "UPLOAD");
  assert.equal(source.url, null);
  assert.equal(usesVisionCamera({ ...still, ...cameraPlacementChanges(still, equipment, false) }), true);
});

test("three functions share one placement and retain independent identities across reload and removal", () => {
  let sensor = normalizeSensorBinding({ id: "multi", equipmentIds: ["E1"], name: "multi",
    capabilities: ["ULTRASONIC", "THERMAL", "VISION"], serialNumber: "us", serverSensorId: "1" });
  assert.equal(connectionFor(sensor, "VISION").serverSensorId, "1");
  sensor = { ...sensor, ...connectionModeChanges(sensor, true) };
  assert.equal(getSetupStepValidation("SENSOR", { equipment, sensors: [sensor] }).target, "sensor-serial");
  for (const [kind, id] of [["VISION", "3"], ["THERMAL", "2"]]) {
    const row = connectionRows(sensor).find((item) => item.deviceKind === kind);
    sensor = { ...sensor, ...connectionChanges(sensor, kind, sensorLookupChanges({ id, serialNumber: kind }, row, "E1")) };
  }
  sensor = normalizeSensorBinding(JSON.parse(JSON.stringify(sensor)));
  assert.deepEqual(connectionRows(sensor).map((row) => [row.id, row.serialNumber, row.serverSensorId]),
    [["multi", "us", "1"], ["multi", "THERMAL", "2"], ["multi", "VISION", "3"]]);
  assert.equal(imageProcessingPayload("project", equipment, sensor).sensorId, "3");
  const thermal = { ...sensor, textureProjection: { kind: "THERMAL", enabled: true } };
  const frame = { bindingId: sensor.id, sensorId: "2", measuredAt: new Date().toISOString(), quality: "GOOD", kind: "THERMAL", url: "https://example.com/ir.jpg" };
  assert.equal(sensorProjectionFrame(thermal, [{ ...frame, sensorId: "3" }]), null);
  assert.equal(sensorProjectionFrame(thermal, [frame]), frame);
  const remaining = { ...sensor, ...capabilityChanges(sensor, ["VISION"]) };
  assert.equal(remaining.serverSensorId, "3");
  assert.equal(remaining.capabilityConnections, null);
});

test("live image-only connections need identity but no pose, optics or physical calibration", () => {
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

test("a top-aligned vision region reaches the rendered cabinet even when the template is shorter", async () => {
  const cabinet = { ...equipment, dimensions: { width: .8, height: 2, depth: .6 },
    enclosure: { enabled: true, width: 1.3, height: 2.35, depth: 2, thickness: .02, doorCount: 0, walls: { front: true } } };
  const targetRegion = { x: .56, y: .9, width: .26, height: .1 };
  const sensor = imageConnection("top", { target: "PROXY", imagePlane: "FRONT", targetRegion });
  const p = sensor.textureProjection;
  const top = new THREE.Vector3((.56 + .13 - .5) * 1.3, 2.35, 1);
  const uv = imagePointUv(top, cabinet, sensor);
  assert.ok(uv && Math.abs(uv[0] - .5) < 1e-6 && Math.abs(uv[1] - 1) < 1e-6);
  assert.equal(imagePointUv(top.clone().setY(2), cabinet, sensor), null);
  assert.equal(resolveImageSurface(cabinet, { ...p, target: "ACTUAL", targetRegion: null }).height, 2);

  const server = await createServer({ configFile: false, envDir: false, server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] }, resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } } });
  try {
    const { generateEnclosure } = await server.ssrLoadModule("/src/features/digitalTwin/editor/generators/EnclosureGenerator.js");
    for (const doorCount of [0, 1]) {
      const item = { ...cabinet, enclosure: { ...cabinet.enclosure, doorCount } };
      const model = generateEnclosure(item, { edgeColor: "#555555" });
      model.updateMatrixWorld(true);
      model.traverse((mesh) => {
        const panel = mesh.userData.enclosurePanel;
        if (!panel) return;
        const surfaceId = panel + "-outside";
        const matrix = imageSurfaceMatrix(resolveImageSurface(item, { ...p, surfaceId }));
        const bounds = new THREE.Box3().setFromBufferAttribute(mesh.geometry.attributes.position)
          .applyMatrix4(mesh.matrixWorld).applyMatrix4(matrix);
        assert.ok(Math.abs(bounds.max.y - 1) < 1e-5, surfaceId + " top edge");
        assert.ok(Math.abs(bounds.min.x + targetRegion.x / targetRegion.width) < 1e-5, surfaceId + " left edge");
        mesh.geometry.dispose();
        mesh.material.dispose();
      });
    }
  } finally { await server.close(); }
});

test("a cropped instrument keeps its pixel proportions in a partial cabinet placement, without a second zoom", () => {
  const face = { width: 1, height: 2.4 };
  const base = { zoom: 3, offsetY: -.3, targetRegion: { x: .25, y: .25, width: .5, height: .5 } };
  const rect = { cropX: .25, cropY: .2, cropWidth: .25, cropHeight: .5 };
  const partial = cutoutFromCrop(rect, UNIT_QUAD, base, face, 1.5);
  const r = partial.targetRegion;
  assert.equal(partial.zoom, 1);
  assert.equal(partial.offsetY, 0);
  assert.equal(r.x + r.width / 2, .5);
  assert.equal(r.y + r.height / 2, .5);
  assert.ok(Math.abs((r.width * face.width) / (r.height * face.height) - .75) < 1e-8);
});

test("free crop masks outside pixels, a single placement corner moves independently, full mode fills the face", () => {
  const points = [[.2, .9], [.75, .8], [.8, .1], [.3, .2]];
  const { box, quad } = boundQuad(points, [.001, .001]);
  const partial = cutoutFromCrop({ cropX: box.x, cropY: box.y, cropWidth: box.width, cropHeight: box.height },
    quad, { targetRegion: { x: .25, y: .25, width: .5, height: .5 } }, equipment.dimensions, 4 / 3);
  const sensor = imageConnection("cutout", partial);
  const uvAt = (s, x, y) => imagePointUv({ x: x * 2 - 1, y: y * 2, z: .5 }, equipment, s);
  const verify = (s, corners) => corners.forEach(([u,v], i) => {
    const r = s.textureProjection.targetRegion ?? { x: 0, y: 0, width: 1, height: 1 };
    const actual = uvAt(s, r.x + r.width * u, r.y + r.height * v);
    assert.ok(actual && actual.every((n, axis) => Math.abs(n - points[i][axis]) < 1e-6));
  });
  verify(sensor, quad);
  assert.equal(uvAt(sensor, .26, .26), null);
  const moved = moveRegionCorner(sensor.textureProjection, 0, [.15, .85]);
  const saved = JSON.parse(JSON.stringify({ ...sensor.textureProjection, ...moved }));
  verify(imageConnection("moved", saved), moved.perspective.target);
  for (const i of [1, 2, 3]) {
    const [x,y] = quad[i];
    const actual = uvAt(imageConnection("moved", saved), .25 + x * .5, .25 + y * .5);
    assert.ok(actual.every((n, axis) => Math.abs(n - points[i][axis]) < 1e-6));
  }
  assert.equal(moveRegionCorner(sensor.textureProjection, 0, [.8, .1]), null);
  verify(imageConnection("full", { ...partial, ...placeCutout(sourceCorners(saved), null) }), UNIT_QUAD);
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

test("viewer keeps the last valid camera texture across missing frames and failed loads until replacement or expiry", async () => {
  const server = await createServer({ configFile: false, envDir: false, server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] }, resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } } });
  const load = THREE.TextureLoader.prototype.load, requests = [];
  const scene = new THREE.Scene(), scan = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 1), new THREE.MeshBasicMaterial());
  scene.add(scan);
  const sensor = imageConnection("viewer"), now = Date.now(), options = { continuousVision: true };
  const frame = (ms) => ({ sensorId: sensor.serverSensorId, kind: "VISION", quality: "GOOD",
    measuredAt: new Date(now + ms).toISOString(), url: `https://example.com/${ms}.jpg` });
  let layer;
  const update = (ms, ...textures) => {
    options.now = now + ms;
    options.textures = textures;
    layer.update();
    return layer.isVisible(sensor.id) ? scan.children[0].material.uniforms.imageMap.value : null;
  };
  try {
    const { bindSensorProjectionLayer } = await server.ssrLoadModule("/src/features/digitalTwin/editor/three/sensorProjectionLayer.js");
    THREE.TextureLoader.prototype.load = (url, accept, progress, fail) => requests.push({ accept, fail });
    layer = bindSensorProjectionLayer({ renderer: {}, renderedEquipment: new Map([[equipment.id, { object: scene, actual: scan, item: equipment }]]),
      markers: new Map(), getSensors: () => [sensor], getOptions: () => options });
    const first = new THREE.Texture(), second = new THREE.Texture();
    assert.equal(update(0, frame(0)), null);
    requests[0].accept(first);
    assert.equal(update(1000, frame(0)), first);
    assert.equal(update(2000, frame(8000)), first);
    assert.equal(requests.length, 1);
    assert.equal(update(3000, frame(8000)), first);
    requests[1].fail();
    assert.equal(update(4000), first);
    assert.equal(update(5000, frame(9000)), first);
    assert.equal(update(6000), first);
    requests[2].accept(second);
    assert.equal(update(9000), second);
    assert.equal(update(25000), null);
    update(26000, frame(26000));
    requests[3].accept(new THREE.Texture());
    assert.ok(update(27000));
    sensor.serverSensorId = "device-02";
    assert.equal(update(28000), null);
  } finally {
    layer?.dispose(); THREE.TextureLoader.prototype.load = load;
    scan.geometry.dispose(); scan.material.dispose();
    await server.close();
  }
});

test("3D edit preview isolates the draft from the world, skips unchanged frames and releases its overlay", async () => {
  const server = await createServer({ configFile: false, envDir: false, server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] }, resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } } });
  const load = THREE.TextureLoader.prototype.load;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const scan = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 1), new THREE.MeshBasicMaterial());
  scene.add(scan);
  const sensor = imageConnection("preview", { opacity: .8 });
  const now = Date.now();
  const options = { now, continuousVision: true, textures: [{ bindingId: sensor.id, kind: "VISION",
    quality: "GOOD", measuredAt: new Date(now).toISOString(), url: "https://example.com/vision.jpg" }] };
  let projectionLayer, preview, target = null, draws = 0, released = false;
  try {
    const { bindSensorProjectionLayer } = await server.ssrLoadModule("/src/features/digitalTwin/editor/three/sensorProjectionLayer.js");
    const { createProjectionEditPreview } = await server.ssrLoadModule("/src/features/digitalTwin/editor/three/projectionEditPreview.js");
    THREE.TextureLoader.prototype.load = (url, accept) => accept(new THREE.Texture());
    const renderer = {
      getRenderTarget: () => target,
      setRenderTarget: (next) => { target = next; },
      render(world, view) {
        assert.ok(target?.isWebGLRenderTarget);
        assert.notEqual(view, camera);
        assert.equal(world, scene);
        assert.equal(scan.children[0].visible, false);
        assert.ok(view.layers.test(scan.children[1].layers));
        assert.ok(!camera.layers.test(scan.children[1].layers));
        assert.equal(scan.children[1].material.uniforms.opacity.value, .25);
        target.addEventListener("dispose", () => { released = true; });
        draws++;
      },
      readRenderTargetPixels() {},
    };
    const context = { renderer, scene, camera, markers: new Map(), getSensors: () => [sensor], getOptions: () => options,
      renderedEquipment: new Map([[equipment.id, { object: scene, actual: scan, item: equipment }]]) };
    projectionLayer = bindSensorProjectionLayer(context);
    projectionLayer.update();
    const original = scan.children[0];
    preview = createProjectionEditPreview({ ...context, projectionLayer });
    const canvas = { parentElement: { clientWidth: 240 }, getContext: () => ({
      createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {},
    }) };
    const request = { canvas, equipmentId: equipment.id, sensorId: sensor.id, direction: "front",
      projection: { ...sensor.textureProjection, opacity: .25 }, ready() {} };
    preview.draw(request, 0);
    preview.draw(request, 200);
    assert.equal(draws, 1);
    preview.draw({ ...request, direction: "back" }, 400);
    assert.equal(draws, 2);
    assert.equal(target, null);
    assert.equal(original.visible, true);
    assert.equal(original.material.uniforms.opacity.value, .8);
    assert.equal(sensor.textureProjection.opacity, .8);
    assert.deepEqual(camera.position.toArray(), [0, 0, 0]);
    preview.dispose();
    preview = null;
    assert.equal(released, true);
    assert.equal(scan.children.length, 1);
    assert.equal(scan.children[0], original);
  } finally {
    preview?.dispose(); projectionLayer?.dispose(); scan.geometry.dispose(); scan.material.dispose();
    THREE.TextureLoader.prototype.load = load; await server.close();
  }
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
