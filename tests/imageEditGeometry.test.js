import test from "node:test";
import assert from "node:assert/strict";
import { cropCorners, cropInView, FULL_VIEW, panView, resizeCrop, zoomAt, zoomView } from "../src/features/digitalTwin/editor/model/imageEditGeometry.js";
import { normalizeSensorProjection, sensorImageTransform } from "../src/features/digitalTwin/editor/model/sensorImageTransform.js";
import { cutoutFromCrop, resizeRegion } from "../src/features/digitalTwin/editor/model/visionCutout.js";
import { projectPoint, UNIT_QUAD } from "../src/features/digitalTwin/editor/model/imageHomography.js";

function near(a, b) {
  assert.ok(a.every((v, i) => Math.abs(v - b[i]) < 1e-8), `${a} vs ${b}`);
}

test("wheel zoom keeps the pointed source pixel under the cursor after rotation, cropping and perspective", () => {
  const p = normalizeSensorProjection({ rotation: 36, flipX: true, pivotY: .2, cropX: .1, cropWidth: .7, offsetX: .12,
    perspective: { enabled: true, source: [[0, 1], [1, 1], [.8, 0], [.2, 0]] } });
  const cursor = [.35, .7];
  const sourceAtCursor = (textureProjection) => projectPoint(sensorImageTransform({ textureProjection }).targetUvToSourceUv, cursor);
  const zoomed = { ...p, ...zoomAt(p, 2, cursor) };
  near(sourceAtCursor(p), sourceAtCursor(zoomed));
  const reset = zoomAt(zoomed, .5, cursor);
  near([reset.zoom, reset.offsetX, reset.offsetY], [1, p.offsetX, p.offsetY]);
});

test("source zoom and pan leave the crop frame stationary and stay within the image", () => {
  const p = { cropX: .1, cropY: .3, cropWidth: .7, cropHeight: .5 };
  const zoomed = zoomView(FULL_VIEW, 2, [.25, .75]);
  near(zoomed, [.125, .375, .5, .5]);
  const view = panView(zoomed, 2, -2);
  near(view, [0, .5, .5, .5]);
  const crop = cropInView(cropInView(p, FULL_VIEW, zoomed), zoomed, view);
  cropCorners(crop).forEach(([u, v], i) => near([(u - view[0]) / view[2], (v - view[1]) / view[3]], cropCorners(p)[i]));
  near(zoomView(view, .1, [.1, .9]), FULL_VIEW);
});

test("each crop corner resizes from its opposite corner and cannot cross it", () => {
  const p = normalizeSensorProjection({});
  for (let i = 0; i < 4; i++) {
    const opposite = (i + 2) % 4;
    const fixed = cropCorners(p)[opposite];
    const resized = resizeCrop(p, i, [.2, .6], FULL_VIEW, [.01, .02]);
    near(cropCorners(resized)[i], [.2, .6]);
    near(cropCorners(resized)[opposite], fixed);
    const min = resizeCrop(p, i, fixed, FULL_VIEW, [.01, .02]);
    near([min.cropWidth, min.cropHeight], [.01, .02]);
    near(cropCorners(min)[opposite], fixed);
  }
});

test("face placement resizes from the opposite corner, locks proportions and stays on the face", () => {
  const region = { x: .2, y: .3, width: .4, height: .2 };
  for (const [i, [right, top]] of UNIT_QUAD.entries()) {
    const point = [right ? .8 : .1, top ? .9 : .1];
    const resized = resizeRegion(region, i, point, false);
    near([resized.x + right * resized.width, resized.y + top * resized.height], point);
    const locked = resizeRegion(region, i, [right ? 2 : -1, top ? 2 : -1], true);
    near([locked.width / locked.height, locked.x + (1 - right) * locked.width, locked.y + (1 - top) * locked.height],
      [2, region.x + (1 - right) * region.width, region.y + (1 - top) * region.height]);
    assert.ok(locked.x >= 0 && locked.y >= 0 && locked.x + locked.width <= 1 && locked.y + locked.height <= 1);
  }
});

test("re-cropping preserves the chosen destination quad and manually sized region", () => {
  const target = [[.1, 1], [.8, .9], [1, 0], [0, .1]];
  const base = normalizeSensorProjection({ targetRegion: { x: .25, y: .6, width: .4, height: .4 },
    perspective: { enabled: true, source: UNIT_QUAD, target } });
  const rect = { cropX: .2, cropY: .3, cropWidth: .4, cropHeight: .5 };
  const face = { width: 1, height: 2 };
  const edited = normalizeSensorProjection({ ...base, ...cutoutFromCrop(rect, UNIT_QUAD, base, face, 1.5) });
  assert.deepEqual(edited.targetRegion, base.targetRegion);
  assert.deepEqual(edited.perspective.target, target);
  const manual = { ...base, perspective: { enabled: false } };
  const resized = { ...manual, ...cutoutFromCrop(rect, UNIT_QUAD, manual, face, 1.5, false) };
  assert.deepEqual(resized.targetRegion, base.targetRegion);
  const camera = cutoutFromCrop(rect, target, normalizeSensorProjection({ visionMapping: "CAMERA" }), null, 1.5);
  assert.deepEqual(camera.perspective.source, target);
  assert.deepEqual(camera.perspective.target, UNIT_QUAD);
});
