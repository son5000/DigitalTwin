import test from "node:test";
import assert from "node:assert/strict";
import { correctedImageSize, renderCorrectedImage } from "../src/features/digitalTwin/editor/model/correctedImage.js";
import { sensorImageTransform } from "../src/features/digitalTwin/editor/model/sensorImageTransform.js";
import { UNIT_QUAD } from "../src/features/digitalTwin/editor/model/imageHomography.js";

const pixels = (width, height, red) => ({ width, height, data: red
  ? new Uint8ClampedArray(red.flatMap((value) => [value, 0, 0, 255])) : new Uint8ClampedArray(width * height * 4) });
const channel = (image, k) => [...image.data].filter((_, index) => index % 4 === k);

test("corrected PNG preserves the top-left pixel order, crop, flip and rotation", async () => {
  const input = pixels(2, 2, [1, 2, 3, 4]);
  for (const [settings, expected] of [[{}, [1, 2, 3, 4]], [{ flipX: true }, [2, 1, 4, 3]],
    [{ rotation: 90 }, [2, 4, 1, 3]], [{ cropY: .5, cropHeight: .5 }, [1, 2]]]) {
    const transform = sensorImageTransform({ textureProjection: settings });
    const output = pixels(2, expected.length / 2);
    await renderCorrectedImage(input, output, transform);
    assert.deepEqual(channel(output, 0), expected);
  }
});

test("perspective output clips to the edited quad with transparent margins and preserves opacity", async () => {
  const transform = sensorImageTransform({ textureProjection: {
    perspective: { enabled: true, source: UNIT_QUAD, target: [[.25, 1], [.75, 1], [1, 0], [0, 0]] },
  } });
  const output = pixels(4, 2);
  await renderCorrectedImage(pixels(2, 2, [10, 20, 30, 40]), output, transform, .5);
  assert.deepEqual(channel(output, 3), [0, 128, 128, 0, 128, 128, 128, 128]);
  // At y=.25 the trapezoid maps back to y=2*.25/(1+.25)=.4 in the source.
  assert.deepEqual(channel(output, 0), [0, 17, 25, 0, 30, 32, 38, 40]);
});

test("export uses the selected surface aspect ratio and limits large textures", () => {
  assert.deepEqual(correctedImageSize(1200, 800, { cropWidth: .5, cropHeight: .5 }, .5), { width: 300, height: 600 });
  assert.deepEqual(correctedImageSize(8000, 4000, { cropWidth: 1, cropHeight: 1 }, 2), { width: 4096, height: 2048 });
});
