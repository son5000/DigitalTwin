import test from "node:test";
import assert from "node:assert/strict";
import { createWebGLRendererLifecycle } from "../src/features/digitalTwin/editor/three/webglRendererLifecycle.js";

function fixture() {
  const events = [];
  const failures = [];
  const canvas = new EventTarget();
  canvas.remove = () => events.push("remove");
  const renderer = { domElement: canvas, dispose: () => events.push("dispose"), forceContextLoss() {
    events.push("release-context");
    canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
  } };
  const owner = createWebGLRendererLifecycle(() => renderer, (error) => failures.push(error.message));
  return { events, failures, canvas, renderer, owner };
}

test("WebGL creation failure is reported without escaping into the editor", () => {
  const failures = [];
  const owner = createWebGLRendererLifecycle(() => { throw new Error("Error creating WebGL context"); }, (error) => failures.push(error.message));
  assert.equal(owner, null);
  assert.deepEqual(failures, ["Error creating WebGL context"]);
});

test("context loss stops the scene once and disposal does not trigger recovery again", () => {
  const { owner, canvas, failures, events } = fixture();
  const lost = new Event("webglcontextlost", { cancelable: true });
  canvas.dispatchEvent(lost);
  canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
  assert.equal(lost.defaultPrevented, true);
  assert.deepEqual(failures, ["WEBGL_CONTEXT_LOST"]);
  owner.dispose();
  owner.dispose();
  assert.deepEqual(events, ["dispose", "release-context", "remove"]);
  assert.deepEqual(failures, ["WEBGL_CONTEXT_LOST"]);
});

test("normal teardown releases the context without reporting a GPU failure", () => {
  const { owner, failures, events } = fixture();
  owner.dispose();
  assert.deepEqual(events, ["dispose", "release-context", "remove"]);
  assert.deepEqual(failures, []);
});

test("a rendering exception uses the same one-time recovery path", () => {
  const { owner, failures } = fixture();
  owner.fail(new Error("render failed"));
  owner.fail(new Error("later failure"));
  owner.dispose();
  assert.deepEqual(failures, ["render failed"]);
});

test("context and canvas are released even if renderer disposal fails", () => {
  const { owner, renderer, events } = fixture();
  renderer.dispose = () => { throw new Error("dispose failed"); };
  assert.throws(() => owner.dispose(), /dispose failed/);
  assert.deepEqual(events, ["release-context", "remove"]);
});
