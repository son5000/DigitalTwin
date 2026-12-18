import test from "node:test";
import assert from "node:assert/strict";
import { createViewerLoadingProgress } from "../src/features/portal/viewer/viewerLoadingProgress.js";
import { scheduleWorldSnapshot } from "../src/features/digitalTwin/editor/three/captureWorldSnapshot.js";

test("viewer progress advances with work, ignores stale updates and resets on retry", () => {
  const loading = createViewerLoadingProgress();
  loading.configuration();
  const start = loading.read();
  loading.assets(.5);
  const middle = loading.read();
  assert.ok(middle > start);
  loading.assets(.2);
  assert.equal(loading.read(), middle);
  loading.assets(1);
  assert.ok(loading.read() > middle);
  loading.models(1);
  loading.textures(1);
  assert.ok(loading.read() < 100);
  loading.complete();
  assert.equal(loading.read(), 100);
  assert.equal(createViewerLoadingProgress().read(), 0);
});

test("the rendered world becomes ready without a second capture when a representative image exists", (t) => {
  const loading = createViewerLoadingProgress({ projectReady: true });
  let check, time = 0;
  t.mock.method(performance, "now", () => time);
  let ready = false;
  const image = { complete: false };
  const normal = { complete: false };
  const root = { traverse: (visit) => visit({ userData: {}, material: {
    map: { isTexture: true, source: { data: image } },
    normalMap: { isTexture: true, source: { data: normal } },
  } }) };
  const cancel = scheduleWorldSnapshot({
    request: { loading, skipThumbnail: true }, getSource: () => ({ roots: [root] }), isReady: () => ready,
    subscribeFrame(fn) { check = fn; return () => { check = null; }; },
    onSnapshot: () => assert.fail("unexpected capture"),
  });
  t.after(cancel);
  const render = () => { time += 120; check(); };
  loading.models(.5);
  const models = loading.read();
  render();
  assert.equal(loading.read(), models);
  ready = true;
  render();
  const textures = loading.read();
  assert.ok(textures > models);
  render();
  assert.equal(loading.read(), textures);
  image.complete = true;
  render();
  assert.ok(loading.read() > textures && loading.read() < 100);
  normal.complete = true;
  render();
  assert.equal(loading.read(), 100);
  assert.equal(check, null);
});
