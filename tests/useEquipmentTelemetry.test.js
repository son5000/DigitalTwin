import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { setImmediate } from "node:timers/promises";
import { validateTelemetry } from "../src/features/digitalTwin/editor/model/monitoringContract.js";
import { sensorProjectionFrame } from "../src/features/digitalTwin/editor/model/sensorProjection.js";

// Run the hook's actual effects with controlled time and transport. No backend
// requests, React internals, or changes to production freshness rules are needed.
const source = readFileSync(new URL("../src/features/digitalTwin/editor/store/useEquipmentTelemetry.js", import.meta.url), "utf8")
  .replace(/^import .*;\r?\n/gm, "").replace("export default function", "function");
function harness(equipmentId = "equipment", suspended = true) {
  const slots = [], effects = [], intervals = new Map(), requests = [], streams = [];
  let cursor = 0, nextTimer = 0, time = Date.parse("2026-12-01T00:00:00Z"), result, hook;
  let props = ["project", equipmentId, [], suspended], frame;
  class Clock extends Date { static now() { return time; } }
  function render(next = props) {
    props = next; cursor = 0; result = hook(...props);
    for (const effect of effects.splice(0)) effect();
    return result;
  }
  hook = runInNewContext(`${source}\nuseEquipmentTelemetry`, {
    Date: Clock, AbortController, validateTelemetry,
    useState(initial) {
      const i = cursor++;
      if (!slots[i]) slots[i] = { value: typeof initial === "function" ? initial() : initial };
      return [slots[i].value, (value) => { slots[i].value = typeof value === "function" ? value(slots[i].value) : value; }];
    },
    useRef(value) { const i = cursor++; return slots[i] ??= { current: value }; },
    useEffect(callback, deps) {
      const i = cursor++, previous = slots[i];
      if (previous && deps.every((value, index) => Object.is(value, previous.deps[index]))) return;
      effects.push(() => { previous?.cleanup?.(); slots[i] = { deps, cleanup: callback() }; });
    },
    setInterval(callback, delay) { const id = ++nextTimer; intervals.set(id, { callback, delay, next: time + delay }); return id; },
    clearInterval(id) { intervals.delete(id); },
    monitoringApiBase: "/test-api", equipmentPath: () => "/equipment",
    loadEquipmentTelemetry: async (_project, equipment, signal) => {
      requests.push(signal);
      return { equipmentId: equipment, textures: frame ? [frame] : [] };
    },
    readAlarmAcknowledgements: () => ({}),
    EventSource: class {
      constructor() { streams.push(this); }
      close() { this.closed = true; }
    },
  });
  render();
  return {
    get current() { return result; }, get time() { return time; }, requests, streams, intervals,
    setFrame(value) { frame = value; },
    render,
    advance(ms) {
      const end = time + ms;
      while (true) {
        const next = [...intervals.values()].sort((a, b) => a.next - b.next)[0];
        if (!next || next.next > end) break;
        time = next.next; next.next += next.delay; next.callback(); render();
      }
      time = end;
      return result;
    },
    async flush() { await setImmediate(); return render(); },
    unmount() { slots.forEach((slot) => slot?.cleanup?.()); },
  };
}

test("수신 중지·설비 미선택 상태에서도 화면 시계는 진행하고 해제 시 정리된다", async () => {
  for (const equipmentId of ["equipment", null]) {
    const h = harness(equipmentId);
    const initial = h.current.now;
    await h.flush();
    h.advance(6200);
    assert.equal(h.current.now - initial, 6000);
    assert.equal(h.requests.length, 0);
    assert.equal(h.streams.length, 0);
    assert.equal(h.intervals.size, 1);
    h.unmount();
    assert.equal(h.intervals.size, 0);
  }
});

test("중지·재개 후 새 영상은 기존 freshness 기준을 사용하고 수신만 정리된다", async () => {
  const h = harness();
  const sensor = { id: "binding", serverSensorId: "sensor", textureProjection: { kind: "VISION" } };
  const frame = (time) => ({ sensorId: "sensor", kind: "VISION", url: "/frame.jpg", quality: "GOOD", measuredAt: new Date(time).toISOString() });
  h.advance(6200);
  const first = frame(h.time);
  h.setFrame(first);
  h.render(["project", "equipment", [], false]);
  await h.flush();
  assert.equal(h.current.status, "CONNECTED");
  assert.equal(sensorProjectionFrame(sensor, h.current.textures, h.current.now), first);
  assert.equal(h.streams.length, 1);
  h.render(["project", "equipment", [], true]);
  assert.equal(h.requests[0].aborted, true);
  assert.equal(h.streams[0].closed, true);
  h.advance(16000);
  assert.equal(sensorProjectionFrame(sensor, [first], h.current.now), null, "기존 영상은 원래 15초 기준으로 만료된다");
  const second = frame(h.time);
  h.setFrame(second);
  h.render(["project", "equipment", [], false]);
  await h.flush();
  assert.equal(sensorProjectionFrame(sensor, h.current.textures, h.current.now), second);
  assert.equal(h.current.textures[0].measuredAt, second.measuredAt);
  assert.equal(h.streams.length, 2);
  assert.equal(h.intervals.size, 1, "수신 재개가 화면 시계를 중복 생성하지 않는다");
  h.unmount();
  assert.equal(h.streams[1].closed, true);
  assert.equal(h.intervals.size, 0);
});
