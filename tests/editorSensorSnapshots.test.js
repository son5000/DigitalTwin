import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { createEditorSnapshots } from "../src/features/digitalTwin/editor/model/editorVisionSnapshots.js";
import { editorSensorSources } from "../src/features/digitalTwin/editor/store/editorVisionFrames.js";
import { sensorProjectionFrame } from "../src/features/digitalTwin/editor/model/sensorProjection.js";

const binding = {
  id: "combo", equipmentIds: ["cabinet"], capabilities: ["VISION", "THERMAL", "ULTRASONIC"],
  capabilityConnections: { VISION: { serverSensorId: "4" }, THERMAL: { serverSensorId: "5" }, ULTRASONIC: { serverSensorId: "6" } },
  textureProjection: { enabled: true, kind: "THERMAL" },
};

test("editor fetches each sensor once across edits and refreshes only the requested source", async (t) => {
  const calls = [];
  const cache = createEditorSnapshots(async (key) => {
    const [kind, sensorId] = JSON.parse(key);
    calls.push(kind);
    return { frame: { kind, sensorId, value: calls.length, measuredAt: new Date(0).toISOString(), quality: "GOOD",
      temperatureGrid: kind === "THERMAL" ? { width: 1, height: 1, values: [25] } : undefined } };
  });
  t.after(cache.dispose);
  const keys = (sensor) => editorSensorSources([sensor], "project").map((source) => source.key);
  const connected = keys(binding);
  cache.sync(connected, [...connected, ...connected]);
  await setImmediate();
  const thermal = connected.find((key) => JSON.parse(key)[0] === "THERMAL");
  const frame = { ...cache.getSnapshot().get(thermal), bindingId: binding.id };
  assert.equal(sensorProjectionFrame(binding, [frame], 600000), frame);
  assert.equal(sensorProjectionFrame(binding, [JSON.parse(JSON.stringify(frame))], 600000), null);
  cache.sync(connected, []);
  cache.sync(connected, keys({ ...binding, fieldOfView: 20, name: "edit", position: { x: 1 } }));
  await setImmediate();
  assert.deepEqual(calls, binding.capabilities);
  for (const key of connected) await Promise.all([cache.refresh(key), cache.refresh(key)]);
  assert.deepEqual(calls, [...binding.capabilities, ...binding.capabilities]);
  cache.sync([], []);
  assert.equal(cache.getSnapshot().size, 0);
});

test("editor keeps pinned temperature data after a failed manual request and never retries implicitly", async (t) => {
  let calls = 0;
  const cache = createEditorSnapshots(async () => {
    if (++calls > 1) throw new Error("unavailable");
    return { frame: { temperatureGrid: { width: 1, height: 1, values: [25] } } };
  });
  t.after(cache.dispose);
  await cache.refresh("5");
  await cache.refresh("5");
  cache.sync(["5"], ["5"]);
  assert.equal(calls, 2);
  assert.deepEqual(cache.getSnapshot().get("5").temperatureGrid.values, [25]);
  assert.match(cache.getSnapshot().get("5").error, /이전 데이터/);
});
