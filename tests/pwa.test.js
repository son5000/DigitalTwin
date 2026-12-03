import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import test from "node:test";

function worker(network = async () => new Response("network")) {
  const events = {}, deleted = [], added = [];
  vm.runInNewContext(fs.readFileSync(new URL("../public/sw.js", import.meta.url), "utf8"), {
    URL, Response, fetch: network,
    self: { location: { origin: "https://app.example" }, addEventListener: (name, handler) => { events[name] = handler; },
      skipWaiting: async () => {}, clients: { claim: async () => {} } },
    caches: { open: async () => ({ addAll: async (paths) => added.push(...paths), match: async () => new Response("offline") }),
      keys: async () => ["unrelated-cache", "check-guard-offline-v0", "check-guard-offline-v1", "check-guard-offline-v2", "check-guard-offline-v3"], delete: async (name) => deleted.push(name) },
  });
  const request = (path, options = {}) => {
    let result;
    events.fetch({ request: { url: new URL(path, "https://app.example").href, method: "GET", mode: "cors", ...options }, respondWith: (response) => { result = response; } });
    return result;
  };
  return { events, request, deleted, added };
}

test("PWA manifest resolves real PNG icons and starts in the project list", () => {
  const manifest = JSON.parse(fs.readFileSync(new URL("../public/manifest.webmanifest", import.meta.url), "utf8"));
  assert.equal(manifest.start_url, "/projects");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.id, "/");
  for (const icon of manifest.icons) {
    const png = fs.readFileSync(new URL(`../public${icon.src}`, import.meta.url));
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.sizes);
  }
});

test("worker never intercepts API, writes, project data, models or cross-origin media", () => {
  const { request } = worker();
  for (const path of ["/api/v1/projects", "/api/v1/frames", "/models/scan.ply", "/assets/model.glb", "/projects?data=private", "https://sensor.example/frame.jpg"]) {
    assert.equal(request(path), undefined);
  }
  assert.equal(request("/api/v1/projects", { mode: "navigate" }), undefined);
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) assert.equal(request("/projects", { method, mode: "navigate" }), undefined);
});

test("navigation preserves HTTP failures and falls back only on network loss", async () => {
  const online = worker(async () => new Response("denied", { status: 403 }));
  assert.equal((await online.request("/viewer?project=private", { mode: "navigate" })).status, 403);
  const offline = worker(async () => { throw new TypeError("offline"); });
  assert.equal(await (await offline.request("/viewer?project=private", { mode: "navigate" })).text(), "offline");
});

test("worker caches only public fallback assets and deletes only its old cache", async () => {
  const { events, deleted, added } = worker();
  let task;
  events.install({ waitUntil: (promise) => { task = promise; } }); await task;
  assert.deepEqual(added, ["/offline.html", "/icons/check-guard-v3-192.png", "/icons/check-guard-v3-512.png"]);
  events.activate({ waitUntil: (promise) => { task = promise; } }); await task;
  assert.deepEqual(deleted, ["check-guard-offline-v0", "check-guard-offline-v1", "check-guard-offline-v2"]);
});
