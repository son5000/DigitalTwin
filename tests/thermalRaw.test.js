import test from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import process from "node:process";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { createServer } from "vite";
import * as THREE from "three";
import { decodeThermalRaw } from "../src/features/digitalTwin/editor/model/thermalRaw.js";
import { cameraThermalBinding } from "../src/features/digitalTwin/editor/model/thermalRoiMask.js";
import { hasConfiguredThermalMask, hasGeneralTemperatureRule, hasThermalMask } from "../src/features/digitalTwin/editor/model/observationSource.js";
import { cameraRegionTemperature, temperaturePixels, temperatureSummary } from "../src/features/digitalTwin/editor/model/thermalFrame.js";

const meta = { sensorId: "5", kind: "THERMAL", resolution: { width: 4, height: 4 }, encoding: "raw_u16le",
  thermalEncoding: "p1-kelvin64", frameIdentifier: "trial:1", rawUrl: "/api/frames/1.raw" };
const bytes = Buffer.alloc(32);
for (let i = 0; i < 16; i++) bytes.writeUInt16LE(64 * (290 + i), i * 2);

test("일반 온도 ROI는 설정 ID가 없어도 센서와 투영된 원본 픽셀 경계를 유지한다", () => {
  const point = { measurements: [{ metric: "GENERAL", rules: [{ metric: "TEMPERATURE", threshold: 20 }] }] };
  assert.equal(hasGeneralTemperatureRule(point), true);
  const raw = { width: 160, height: 120, settingsId: "", captureCalibrationRevision: 1714 };
  const frame = { sensorId: "5", raw, temperatureGrid: { width: 160, height: 120, values: new Float32Array(19200) } };
  const data = new Uint8Array([1610, 1611, 1770, 1610].flatMap((i) => [i & 255, i >> 8, 0, 1]));
  const map = { data, sensorIds: ["fe-thermal", "other"] };
  const binding = cameraThermalBinding(map, () => frame);
  assert.equal(binding.sensorId, "fe-thermal");
  assert.equal(binding.serverSensorId, "5");
  assert.equal(hasThermalMask(binding), true);
  assert.equal(hasConfiguredThermalMask(binding), false);
  const expected = { coordinateSpace: "NATIVE_RAW_PIXEL_EDGES", width: 160, height: 120,
    calibrationRevision: 1714, polygon: [[12, 10], [12, 11], [11, 11], [11, 12], [10, 12], [10, 10]] };
  assert.deepEqual(binding.rawMask, expected);
  raw.settingsId = "  ";
  assert.deepEqual(cameraThermalBinding(map, () => frame).rawMask, expected);
  assert.equal(cameraThermalBinding(map, () => ({ ...frame, raw: { ...raw, width: 80 } })).rawMask, undefined);
  assert.equal(cameraThermalBinding(map, () => ({ ...frame, raw: { ...raw, captureCalibrationRevision: null } })).rawMask, undefined);
  raw.settingsId = "settings-1";
  const configured = cameraThermalBinding(map, () => frame);
  assert.equal(hasConfiguredThermalMask(configured), true);
  assert.deepEqual(configured.rawMask, { ...expected, settingsId: "settings-1" });
  assert.equal(cameraThermalBinding(map, () => ({ ...frame, sample: true })), null);
  data[3] = 2;
  assert.throws(() => cameraThermalBinding(map, () => frame), /여러 대/);
});

test("P1 RAW decodes little-endian values and rejects unknown encodings and sizes", () => {
  const grid = decodeThermalRaw(bytes, meta);
  assert.equal(grid.values[0], 16.85);
  assert.equal(grid.values[15], 31.85);
  assert.throws(() => decodeThermalRaw(bytes.subarray(1), meta));
  assert.throws(() => decodeThermalRaw(bytes, { ...meta, thermalEncoding: "unknown" }));
  assert.throws(() => decodeThermalRaw(bytes, { ...meta, resolution: { width: -4, height: -4 } }));
});

test("camera ROI skips missing pixels and pixels belonging to a different thermal camera", () => {
  const pixels = { width: 2, height: 2, values: [13, NaN, 100, 15], sourceIndices: [1, 0, 2, 1],
    sources: [{ sensorId: "A" }, { sensorId: "B" }] };
  const rect = { x: 0, y: 0, width: 1, height: 1 };
  assert.deepEqual(cameraRegionTemperature(pixels, rect, "A").summary, { min: 13, max: 15, average: 14, count: 2 });
  assert.equal(cameraRegionTemperature(pixels, rect, "C"), null);
});

// Optionally replay a captured frame without checking equipment data into the repository.
function capture() {
  const dir = process.env.P1_CAPTURE_DIR;
  if (!dir) return { frame: meta, raw: bytes };
  const { raw } = JSON.parse(readFileSync(join(dir, "metadata.txt"), "utf8"));
  const data = readFileSync(join(dir, "sensor-5.raw"));
  assert.equal(createHash("sha256").update(data).digest("hex"), raw.sha256);
  return { raw: data, frame: { ...meta, frameIdentifier: raw.frameIdentifier, encoding: raw.encoding,
    thermalEncoding: raw.thermalEncoding, resolution: { width: raw.width, height: raw.height } } };
}

test("thermal frame API → P1 grid → scan texture, plane and virtual camera ROIs", async (t) => {
  const originalBase = process.env.VITE_MONITORING_API_BASE;
  t.after(() => {
    if (originalBase === undefined) delete process.env.VITE_MONITORING_API_BASE;
    else process.env.VITE_MONITORING_API_BASE = originalBase;
  });
  process.env.VITE_MONITORING_API_BASE = "https://example.com/api/fe/v1";
  const server = await createServer({ configFile: false, envDir: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } } });
  t.after(() => server.close());
  const { getSensorFrame } = await server.ssrLoadModule("/src/features/digitalTwin/editor/api/monitoringClient.js");
  const { createSensorSceneLayer } = await server.ssrLoadModule("/src/features/digitalTwin/editor/three/sensorSceneLayer.js");
  const { bindSensorProjectionLayer } = await server.ssrLoadModule("/src/features/digitalTwin/editor/three/sensorProjectionLayer.js");
  const { frame, raw } = capture();
  const now = Date.now(), measuredAt = new Date(now).toISOString();
  const { width, height } = frame.resolution;
  const headers = { "Content-Type": "application/octet-stream", "X-Frame-Identifier": frame.frameIdentifier };
  let payload = raw, metadata = { ...frame, measuredAt };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.cache, "no-store");
    if (url === "https://example.com/api/fe/v1/sensors/5/frame?kind=THERMAL") return Response.json(metadata);
    assert.equal(url, "https://example.com" + frame.rawUrl);
    return new Response(payload, { headers });
  });
  const get = () => getSensorFrame("5", undefined, "THERMAL");
  const result = await get();
  assert.equal(result.url, null);
  const grid = result.temperatureGrid, summary = temperatureSummary(grid);
  assert.equal(summary.count, width * height);
  const sensor = { id: "p1", capabilities: ["THERMAL"], equipmentIds: ["E"], serverSensorId: "5", dataSource: "SERVER",
    fieldOfView: 40, aspectRatio: width / height, near: .1, far: 3, position: { x: 0, y: 1, z: 2 },
    rotation: { x: Math.PI / 2, y: 0, z: 0 }, textureProjection: { enabled: true, kind: "THERMAL", palette: "JET" } };
  const host = new THREE.Group(), scan = new THREE.Mesh(new THREE.PlaneGeometry(3, 3), new THREE.MeshBasicMaterial());
  scan.position.y = 1;
  host.add(scan);
  const renderedEquipment = new Map([["E", { object: host, actual: scan, item: { id: "E", dimensions: { width: 3, height: 3, depth: 1 } } }]]);
  const scene = createSensorSceneLayer({ root: host, renderedEquipment, origin: {}, defaultOverlayVisible: false });
  scene.update({ sensors: [sensor] });
  const renderer = { getRenderTarget: () => null, getViewport: v => v, getScissor: v => v, getScissorTest: () => false,
    getClearColor: c => c, getClearAlpha: () => 1, setRenderTarget() {}, setViewport() {}, setScissor() {},
    setScissorTest() {}, setClearColor() {}, clear() {}, render(root) { root.updateMatrixWorld(true); } };
  const options = { now, mode: "THERMAL", textures: [{ ...result, quality: "GOOD" }] };
  const layer = bindSensorProjectionLayer({ renderer, renderedEquipment, markers: scene.markers, getOptions: () => options, getSensors: () => [sensor] });
  t.after(() => { layer.dispose(); scene.dispose(); scan.geometry.dispose(); scan.material.dispose(); });
  layer.update();
  const overlay = scan.children.find((item) => item.userData.thermalProjection);
  assert.ok(overlay?.visible);
  const texture = overlay.material.uniforms.imageMap.value;
  assert.ok(texture.isDataTexture);
  const image = temperaturePixels(grid, summary.min, summary.max, "JET", false);
  assert.deepEqual(texture.image.data.slice(-width * 4), image.slice(0, width * 4));
  const point = { equipmentId: "E", geometryType: "PLANE", localPosition: { x: 0, y: 1, z: 0 }, planeWidth: .8, planeHeight: .8 };
  const plane = layer.sampleObservationTemperature(point);
  assert.ok(plane?.summary.count > 0 && plane.summary.count < summary.count);
  assert.equal(layer.sampleObservationTemperature({ ...point, thermalBinding: { sensorId: "other" } }), null);
  // Reproduce the GPU's bottom-up source-index map for an unobstructed camera view.
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const offset = ((height - 1 - Math.floor(i / width)) * width + i % width) * 4;
    data.set([i & 255, (i >> 8) & 255, i >> 16, 1], offset);
  }
  const camera = layer.sampleCameraTemperature("E", { width, height, data, sensorIds: ["p1"] });
  const area = cameraRegionTemperature(camera.pixels, { x: .75, y: .75, width: .25, height: .25 }, "p1").summary;
  assert.equal(area.count, width * height / 16);
  if (process.env.P1_CAPTURE_DIR) {
    t.diagnostic(JSON.stringify({ summary, plane: plane.summary, area }));
    const values = [];
    for (let y = .75 * height; y < height; y++) for (let x = .75 * width; x < width; x++) {
      values.push(raw.readUInt16LE((y * width + x) * 2) / 64 - 273.15);
    }
    assert.ok(Math.abs(area.average - values.reduce((sum, v) => sum + v, 0) / values.length) < .00001);
  } else assert.ok(Math.abs(area.average - 31.85) < .00001);
  options.now += 61000;
  layer.update();
  assert.equal(layer.isVisible("p1"), false);
  assert.equal(layer.sampleObservationTemperature(point), null);
  const { editorSnapshot } = await server.ssrLoadModule("/src/features/digitalTwin/editor/model/editorVisionSnapshots.js");
  const pinned = { ...options.textures[0], bindingId: sensor.id, [editorSnapshot]: true };
  options.textures = [pinned];
  layer.update();
  assert.equal(layer.isVisible("p1"), true);
  options.textures = [{ ...pinned, loading: true }];
  options.now += 600000;
  layer.update();
  assert.deepEqual(layer.sampleObservationTemperature(point).summary, plane.summary);
  options.textures = [JSON.parse(JSON.stringify(pinned))];
  layer.update();
  assert.equal(layer.isVisible("p1"), false);
  headers["X-Frame-Identifier"] = "wrong";
  await assert.rejects(get(), /촬영 정보/);
  headers["X-Frame-Identifier"] = frame.frameIdentifier;
  payload = raw.subarray(1);
  await assert.rejects(get(), /크기/);
  payload = Buffer.concat([raw, raw]);
  await assert.rejects(get(), /초과/);
  headers["Content-Type"] = "image/jpeg";
  await assert.rejects(get(), /형식/);
  metadata = { sensorId: "5", kind: "THERMAL", measuredAt, url: "/api/frames/1.jpg" };
  const jpeg = await get();
  assert.equal(jpeg.url, "https://example.com/api/frames/1.jpg");
  assert.equal(jpeg.temperatureGrid, undefined);
  assert.equal(jpeg.thermalError, undefined);

  // A backend rollout can switch formats while the same viewer is open.
  metadata = { ...metadata, ...frame };
  headers["Content-Type"] = "application/octet-stream";
  payload = raw;
  const both = await get();
  assert.deepEqual(both.temperatureGrid, grid);
  assert.equal(both.thermalError, undefined);

  headers["X-Request-ID"] = "raw-request";
  headers["X-Frame-Identifier"] = "different-capture";
  const fallback = await get();
  assert.equal(fallback.url, jpeg.url);
  assert.equal(fallback.temperatureGrid, undefined);
  assert.equal(fallback.thermalError.requestId, "raw-request");
  assert.match(fallback.thermalError.message, /촬영 정보/);

  metadata.frameIdentifier = headers["X-Frame-Identifier"];
  metadata.measuredAt = new Date(now + 2000).toISOString();
  payload = Buffer.from(raw);
  payload.writeUInt16LE(64 * 300, 0);
  const next = await get();
  assert.equal(next.temperatureGrid.values[0], 26.85);
  assert.equal(next.thermalError, undefined);
});
