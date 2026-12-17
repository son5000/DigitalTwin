import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, writeFile, unlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { readVisionSampleCatalog } from "../scripts/vision-sample-catalog.mjs";
import { activeVisionSample, sensorImageTransform, VISION_SAMPLE_URL } from "../src/features/digitalTwin/editor/model/sensorImageTransform.js";
import { sensorProjectionFrame } from "../src/features/digitalTwin/editor/model/sensorProjection.js";
import { normalizeSensorBinding } from "../src/features/digitalTwin/editor/model/equipmentDetailModel.js";
import { activeThermalSample, THERMAL_SAMPLE_URL } from "../src/features/digitalTwin/editor/model/thermalFrame.js";
import { fetchVisionSamples, resolveVisionSampleUrl, TEXTURE_SAMPLES } from "../src/features/digitalTwin/editor/model/visionSamples.js";

test("카메라와 도형은 각 폴더의 JPG·JPEG·PNG를 모두 읽고 식별자만 표시한다", async (t) => {
  const folder = await mkdtemp(path.join(tmpdir(), "digitaltwin-vision-samples-"));
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(folder)), path.resolve(tmpdir()));
    assert.ok(path.basename(folder).startsWith("digitaltwin-vision-samples-"));
    await rm(folder, { recursive: true, force: true });
  });
  assert.deepEqual(await readVisionSampleCatalog(folder), []);
  const samples = path.join(folder, "vision_camera");
  const textures = path.join(folder, "vision_texture");
  await mkdir(textures);
  await writeFile(path.join(textures, "sample_고압차단기반(뒤).png"), "fixture");
  await mkdir(samples);
  const special = "sample_동력용 저압반(앞) #1 50%.PNG";
  const names = ["sample_10.jpg", "sample_2.JPG", "sample_foo.bar.png", special,
    "smaple_조명용변압기반(앞).png", "다른 사진.jpg", "정면.JPEG", "sample_.png"];
  await Promise.all([...names, "sample_photo.webp", "sample_demo.gif", "thermal_sample.csv", "ignore.jpg.txt"]
    .map((name) => writeFile(path.join(samples, name), "fixture")));
  await mkdir(path.join(samples, "sample_folder.jpg"));
  const catalog = await readVisionSampleCatalog(folder);
  assert.deepEqual(new Set(catalog.map((item) => item.name)), new Set(names));
  assert.ok(catalog.findIndex(({ name }) => name === "sample_2.JPG") < catalog.findIndex(({ name }) => name === "sample_10.jpg"));
  const url = "/vision_camera/" + encodeURIComponent(special);
  assert.equal(catalog.find((item) => item.name === special).url, url);
  const textureCatalog = await readVisionSampleCatalog(folder, "/", TEXTURE_SAMPLES);
  t.mock.method(globalThis, "fetch", async (path) => {
    if (path === "/vision_texture/vision-samples.json") return Response.json(textureCatalog);
    assert.equal(path, "/vision_camera/vision-samples.json");
    return Response.json(catalog);
  });
  const cameraItems = await fetchVisionSamples();
  assert.deepEqual(new Set(cameraItems.map((item) => item.label)), new Set(["10", "2", "foo.bar", "동력용 저압반(앞) #1 50%",
    "조명용변압기반(앞)", "다른 사진", "정면", "sample_"]));
  for (const item of cameraItems) assert.equal(resolveVisionSampleUrl(item.url), item.url);
  assert.deepEqual((await fetchVisionSamples(undefined, TEXTURE_SAMPLES)).map((item) => item.label), ["고압차단기반(뒤)"]);
  assert.equal(activeVisionSample({ projectionSample: { enabled: true, url } }).url, url);
  await writeFile(path.join(samples, "sample_new.jpg"), "fixture");
  await unlink(path.join(samples, "sample_2.JPG"));
  const refreshed = await readVisionSampleCatalog(folder, "/editor/");
  assert.ok(refreshed.some((item) => item.url === "/editor/vision_camera/sample_new.jpg"));
  assert.ok(!refreshed.some((item) => item.name === "sample_2.JPG"));
});

test("카메라마다 선택한 샘플 URL·원본 크기·변환값이 저장 복원과 프레임·내보내기에 유지된다", () => {
  const cameras = [1, 2].map((number) => normalizeSensorBinding({
    id: `camera-${number}`, capabilities: ["VISION"], serverSensorId: `server-${number}`, serialNumber: `serial-${number}`,
    projectionSample: { enabled: true, url: `/vision_camera/sample_${number}.jpg`, width: number * 1000, height: 750, loadedAt: "2026-11-25T00:00:00.000Z" },
    textureProjection: { enabled: true, kind: "VISION", offsetX: number / 10, rotation: 45 },
  }));
  const restored = JSON.parse(JSON.stringify(cameras)).map(normalizeSensorBinding);
  for (const [index, camera] of restored.entries()) {
    assert.deepEqual(activeVisionSample(camera), cameras[index].projectionSample);
    assert.equal(sensorProjectionFrame(camera, []).url, camera.projectionSample.url);
    const exported = sensorImageTransform(camera);
    assert.equal(exported.source.type, "SAMPLE");
    assert.equal(exported.source.url, camera.projectionSample.url);
    assert.equal(exported.source.width, camera.projectionSample.width);
    assert.equal(camera.textureProjection.offsetX, (index + 1) / 10);
    assert.equal(camera.serverSensorId, `server-${index + 1}`);
    assert.equal(camera.serialNumber, `serial-${index + 1}`);
  }
  restored[0].projectionSample = null;
  assert.equal(activeVisionSample(restored[0]), null);
  assert.equal(activeVisionSample(restored[1]).url, "/vision_camera/sample_2.jpg");
});

test("샘플은 지정된 로컬 이미지 경로와 기존 경로만 허용하고 해제 상태를 존중한다", () => {
  for (const url of [VISION_SAMPLE_URL, "/samples/sample_3.jpg", "/samples/sample_12.PNG", "/samples/sample_4.webp"]) {
    assert.equal(activeVisionSample({ projectionSample: { enabled: true, url } }).url, url.replace("/samples/", "/vision_camera/"));
    assert.equal(activeVisionSample({ projectionSample: { enabled: false, url } }), null);
  }
  assert.equal(resolveVisionSampleUrl("/samples/sample_2_A.jpg", ["sample_2_A.jpg"]), "/vision_texture/sample_2_A.jpg");
  for (const url of ["/vision_texture/..%2Fbad.png", "/vision_texture/a%5Cb.jpg", "/vision_texture/bad%.jpg", "https://example.com/samples/sample_1.jpg", "//example.com/sample_1.jpg", "/samples/../sample_1.jpg", "/samples/sample_1.svg", "/samples/sample_1.jpg?other=1", "", null]) {
    assert.equal(activeVisionSample({ projectionSample: { enabled: true, url } }), null);
  }
});

test("기존 열화상 CSV 참조는 이동된 파일을 사용한다", () => {
  const thermalSample = { enabled: true, url: "/samples/thermal_sample.csv" };
  assert.equal(activeThermalSample({ thermalSample }).url, THERMAL_SAMPLE_URL);
  assert.equal(THERMAL_SAMPLE_URL, "/vision_camera/thermal_sample.csv");
});
