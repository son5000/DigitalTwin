import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { createAlarmMonitor } from "../desktop/alarms.cjs";

const config = { VITE_PROJECT_API_BASE: "http://localhost/api/v1", VITE_MONITORING_API_BASE: "http://localhost/api/fe/v1" };
const response = (value) => ({ ok: true, json: async () => value });
const event = { alarm_id: "4", roiId: "roi", severity: "WARNING", state: "OPEN" };

test("desktop follows project pages and separates server UUID, mapping ID, equipment and alarm identity", async (t) => {
  const requests = [], notifications = [];
  const monitor = createAlarmMonitor(config, async (url) => {
    const { pathname, searchParams } = new URL(url);
    requests.push(pathname);
    if (pathname === "/api/v1/projects") {
      const id = searchParams.has("cursor") ? "b" : "a";
      return response({ data: { items: [{ id, name: id, revision: 2 }], nextCursor: id === "a" ? "next" : null } });
    }
    if (pathname.startsWith("/api/v1/projects/")) {
      const id = pathname.split("/").at(-1);
      return response({ data: { project: { id, revision: 2, externalProjectId: "external-" + id, layout: {
        observationConfig: { sensorBindings: [{ equipmentIds: ["eq"] }], observationPoints: [{ id: "roi", equipmentId: "eq", name: "온도" }] },
        equipmentByFloorId: { floor: [{ id: "eq", name: "차단기" }] },
      } } } });
    }
    return response({ alarms: [event, { ...event, id: "5", alarm_id: "5", state: "ACKED" },
      { ...event, alarm_id: "6", clearedAt: "2026-12-30" }, { ...event, alarm_id: "7", acknowledgedAt: "2026-12-30" }] });
  }, (alarms, notify) => notifications.push({ alarms, notify }));
  t.after(() => monitor.stop());
  await monitor.start();
  assert.deepEqual(requests.filter((path) => path.endsWith("/alarms")).sort(),
    ["a", "b"].map((id) => "/api/fe/v1/projects/external-" + id + "/equipment/eq/alarms"));
  assert.deepEqual(monitor.pending().map((a) => [a.projectId, a.equipmentId, a.name]).sort(), [["a", "eq", "온도"], ["b", "eq", "온도"]]);
  monitor.dismiss(monitor.pending()[0].key);
  assert.equal(notifications.at(-1).notify, false);
  assert.equal(monitor.pending().length, 1);
  assert.equal(requests.length, 6);
});

test("desktop ignores repeats, survives outages, honors server clearance and stops on server change", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let rows = [event], calls = 0, wakeups = 0, layouts = 0;
  const monitor = createAlarmMonitor(config, async (url) => {
    if (url.includes("limit=")) return response({ items: [{ id: "p", revision: 1, name: "test" }] });
    if (url.includes("mode=editor")) {
      layouts++;
      return response({ project: { id: "p", revision: 1, layout: { equipment: [{ id: "eq" }] } } });
    }
    calls++;
    if (!rows) throw new Error("offline");
    return response({ data: { alarms: rows } });
  }, (_, notify) => { if (notify) wakeups++; });
  t.after(() => monitor.stop());
  const tick = async () => { t.mock.timers.tick(5000); await setImmediate(); };
  await monitor.start();
  monitor.dismiss(monitor.pending()[0].key);
  await tick();
  rows = null;
  await tick();
  rows = [event];
  await tick();
  assert.equal(monitor.pending().length, 0);
  assert.equal(wakeups, 1);
  rows = [{ ...event, state: "CLEARED" }];
  await tick();
  rows = [{ ...event, alarm_id: "9", severity: "CRITICAL" }];
  await tick();
  assert.equal(wakeups, 2);
  assert.equal(monitor.pending()[0].danger, true);
  rows = [{ ...rows[0], state: "ACKED" }];
  await tick();
  assert.deepEqual(monitor.pending(), []);
  monitor.stop();
  await tick();
  assert.equal(calls, 7);
  assert.equal(layouts, 1);
});
