import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, writeFile, unlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { readVisionSampleCatalog } from "../scripts/vision-sample-catalog.mjs";
import { activeVisionSample, sensorImageTransform, VISION_SAMPLE_URL } from "../src/features/digitalTwin/editor/model/sensorImageTransform.js";
import { sensorProjectionFrame } from "../src/features/digitalTwin/editor/model/sensorProjection.js";
import { normalizeSensorBinding } from "../src/features/digitalTwin/editor/model/equipmentDetailModel.js";

test("샘플 목록은 번호순이며 이미지 파일만 포함하고 추가·삭제를 다시 읽는다", async (t) => {
  const folder = await mkdtemp(path.join(tmpdir(), "digitaltwin-vision-samples-"));
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(folder)), path.resolve(tmpdir()));
    assert.ok(path.basename(folder).startsWith("digitaltwin-vision-samples-"));
    await rm(folder, { recursive: true, force: true });
  });
  assert.deepEqual(await readVisionSampleCatalog(folder), []);
  const samples = path.join(folder, "samples");
  await mkdir(samples);
  await Promise.all(["sample_10.jpg", "sample_2.JPG", "sample_1.png", "sample_3.jpeg", "sample_4.webp", "sample_5.gif", "sample_bad.jpg", "thermal_sample.csv", "other.jpg"].map((name) => writeFile(path.join(samples, name), "fixture")));
  await mkdir(path.join(samples, "sample_6.jpg"));
  assert.deepEqual((await readVisionSampleCatalog(folder)).map((item) => item.name), ["sample_1.png", "sample_2.JPG", "sample_3.jpeg", "sample_4.webp", "sample_10.jpg"]);
  await writeFile(path.join(samples, "sample_7.jpg"), "fixture");
  await unlink(path.join(samples, "sample_2.JPG"));
  const refreshed = await readVisionSampleCatalog(folder, "/editor/");
  assert.deepEqual(refreshed.map((item) => item.name), ["sample_1.png", "sample_3.jpeg", "sample_4.webp", "sample_7.jpg", "sample_10.jpg"]);
  assert.equal(refreshed[0].url, "/editor/samples/sample_1.png");
});

test("카메라마다 선택한 샘플 URL·원본 크기·변환값이 저장 복원과 프레임·내보내기에 유지된다", () => {
  const cameras = [1, 2].map((number) => normalizeSensorBinding({
    id: `camera-${number}`, capabilities: ["VISION"], serverSensorId: `server-${number}`, serialNumber: `serial-${number}`,
    projectionSample: { enabled: true, url: `/samples/sample_${number}.jpg`, width: number * 1000, height: 750, loadedAt: "2026-11-25T00:00:00.000Z" },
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
  assert.equal(activeVisionSample(restored[1]).url, "/samples/sample_2.jpg");
});

test("샘플은 지정된 로컬 이미지 경로와 기존 경로만 허용하고 해제 상태를 존중한다", () => {
  for (const url of [VISION_SAMPLE_URL, "/samples/sample_3.jpg", "/samples/sample_12.PNG", "/samples/sample_4.webp"]) {
    assert.equal(activeVisionSample({ projectionSample: { enabled: true, url } }).url, url);
    assert.equal(activeVisionSample({ projectionSample: { enabled: false, url } }), null);
  }
  for (const url of ["https://example.com/samples/sample_1.jpg", "//example.com/sample_1.jpg", "/samples/../sample_1.jpg", "/samples/sample_1.svg", "/samples/sample_1.jpg?other=1", "", null]) {
    assert.equal(activeVisionSample({ projectionSample: { enabled: true, url } }), null);
  }
});
