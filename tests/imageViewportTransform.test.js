import test from "node:test";
import assert from "node:assert/strict";
import { clampImageTransform, INITIAL_IMAGE_TRANSFORM, zoomImageAt } from "../src/features/digitalTwin/editor/model/imageViewportTransform.js";

test("휠 확대는 포인터 아래의 이미지 위치를 유지한다", () => {
  const result = zoomImageAt(INITIAL_IMAGE_TRANSFORM, 2, 100, -50, 800, 400);
  assert.deepEqual(result, { scale: 2, x: -100, y: 50 });
  assert.equal((100 - result.x) / result.scale, 100);
  assert.equal((-50 - result.y) / result.scale, -50);
});

test("이동은 이미지 경계를 넘지 않고 축소 시 원위치로 돌아간다", () => {
  assert.deepEqual(clampImageTransform({ scale: 2, x: 999, y: -999 }, 800, 400), { scale: 2, x: 400, y: -200 });
  assert.deepEqual(zoomImageAt({ scale: 2, x: 100, y: 50 }, .5, 100, 50, 800, 400), INITIAL_IMAGE_TRANSFORM);
  assert.equal(zoomImageAt(INITIAL_IMAGE_TRANSFORM, 20, 0, 0, 800, 400).scale, 8);
});
