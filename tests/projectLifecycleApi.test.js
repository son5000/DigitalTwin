import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

let server, config, viewer, editor, list, deletion;
const originalFetch = globalThis.fetch;
const originalChannel = globalThis.BroadcastChannel;
before(async () => {
  globalThis.BroadcastChannel = undefined;
  server = await createServer({ configFile: false, envDir: false,
    define: { "import.meta.env.VITE_PROJECT_API_BASE": JSON.stringify("https://fixture.invalid/api/v1") },
    cacheDir: "node_modules/.vite-project-lifecycle-tests", optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, watch: null },
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } } });
  const load = (name) => server.ssrLoadModule(`/src/features/portal/projects/${name}.js`);
  [config, viewer, editor, list, deletion] = await Promise.all([load("projectConfigurationApi"), load("projectViewerApi"), load("projectEditApi"), load("projectListApi"), load("projectDeleteApi")]);
});
after(async () => { globalThis.fetch = originalFetch; globalThis.BroadcastChannel = originalChannel; await server?.close(); });

test("editor and viewer read the latest save even without a publication or with an older one", async () => {
  let revision = 0, publishedRevision = null, deleted = false;
  const layouts = new Map();
  globalThis.fetch = async (url, options) => {
    const { pathname, searchParams } = new URL(url);
    const method = options.method ?? "GET";
    const body = options.body ? JSON.parse(options.body) : null;
    assert.equal(options.cache, "no-store");
    assert.equal(options.credentials, "same-origin");
    const ok = (data) => Response.json({ request_id: "trace", data });
    if (pathname === "/api/v1/projects" && method === "POST") {
      assert.equal(body.externalProjectId, "local-id");
      assert.ok(body.clientRequestId);
      return ok({ project: { id: "server-id", externalProjectId: body.externalProjectId, revision: 0 } });
    }
    if (pathname === "/api/v1/projects") return ok({ items: deleted ? [] : [{ id: "server-id", externalProjectId: "local-id", name: "설비", scope: "SINGLE_EQUIPMENT", revision, publishedRevision }], nextCursor: null });
    assert.ok(pathname.startsWith("/api/v1/projects/server-id"));
    if (method === "DELETE") { deleted = true; return new Response(null, { status: 204 }); }
    if (deleted) return Response.json({ error: { code: "PROJECT_DELETED", message: "deleted" } }, { status: 410 });
    if (pathname.endsWith("/draft")) {
      assert.equal(method, "PUT");
      assert.equal(body.baseRevision, revision);
      layouts.set(++revision, body.layout);
      return ok({ projectId: "server-id", revision });
    }
    assert.equal(method, "GET");
    assert.equal(pathname, "/api/v1/projects/server-id");
    assert.equal(searchParams.get("mode"), "editor");
    return ok({ project: { id: "server-id", externalProjectId: "local-id", revision, layout: layouts.get(revision), assetManifest: [] } });
  };
  const layout = { version: 18, name: "설비", hierarchy: { nodes: [] }, observationWorkflow: { configured: false, scopeType: "SINGLE_EQUIPMENT" },
    equipmentByFloorId: {}, viewerPreset: { arbitraryNestedFutureField: { values: [0, false, null] } },
    equipmentAssetBindings: [], sensorBindings: [], observationPoints: [], serverBindings: [],
    observationConfig: { equipmentAssetBindings: [], sensorBindings: [], observationPoints: [], serverBindings: [] } };
  const project = await config.createBackendProject("local-id", layout);
  await config.saveProjectConfiguration(project.id, layout);
  assert.deepEqual((await viewer.loadViewerProjectConfiguration(project.id)).layout, layout);
  assert.deepEqual((await editor.loadEditableProject(project.id)).layout, layout);
  publishedRevision = 1; // An older server-side publication must not select the viewer's version.
  const sensors = Array.from({ length: 12 }, (_, i) => ({ id: "sensor-" + i, serialNumber: i === 0 ? "SN-1" : "" }));
  const changed = { ...layout, name: "설비 수정", sensorBindings: sensors,
    observationConfig: { ...layout.observationConfig, sensorBindings: sensors },
    viewerPreset: { ...layout.viewerPreset, backgroundTheme: "DARK" } };
  await config.saveProjectConfiguration(project.id, changed, undefined, 1);
  const latest = await viewer.loadViewerProjectConfiguration(project.id);
  assert.equal(latest.revision, 2);
  assert.deepEqual(latest.layout, changed);
  assert.deepEqual((await editor.loadEditableProject(project.id)).layout, changed);
  const row = (await list.listProjectConfigurations()).items[0];
  assert.equal(row.projectId, project.id);
  assert.equal(row.savedRevision, 2);
  await deletion.deleteProjectConfiguration(project.id);
  assert.equal((await list.listProjectConfigurations()).items.length, 0);
  await assert.rejects(viewer.loadViewerProjectConfiguration(project.id), (error) => error.status === 410);
});

test("revision conflict stops the save without forcing an overwrite", async () => {
  const requests = [];
  globalThis.fetch = async (url) => {
    requests.push(url);
    return Response.json({ error: { code: "REVISION_CONFLICT", message: "changed" } }, { status: 409 });
  };
  await assert.rejects(config.saveProjectConfiguration("server", { version: 18, hierarchy: { nodes: [] } }), (error) => error.code === "REVISION_CONFLICT");
  assert.equal(requests.length, 1);
  assert.ok(requests[0].endsWith("/projects/server/draft"));
});
