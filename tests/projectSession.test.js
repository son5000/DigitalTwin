import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

let vite, session, projects, bundle, files, loader, initialization, persistence, equipment, textures;
const original = Object.fromEntries(["window", "fetch", "BroadcastChannel"].map((key) => [key, globalThis[key]]));
before(async () => {
  globalThis.BroadcastChannel = undefined;
  vite = await createServer({ configFile: false, envDir: false, optimizeDeps: { noDiscovery: true, include: [] },
    define: { "import.meta.env.VITE_PROJECT_API_BASE": JSON.stringify("https://offline.invalid/api/v1") },
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } } });
  const load = (path) => vite.ssrLoadModule(`/src/features/${path}`);
  session = await load("portal/projects/projectSession.js");
  projects = await load("portal/projects/projectRepository.js");
  bundle = await load("portal/projects/projectBundle.js");
  files = await load("portal/projects/projectBundleFiles.js");
  loader = await load("portal/projects/projectViewerLoader.js");
  initialization = await load("digitalTwin/editor/model/layoutInitialization.js");
  persistence = await load("portal/projects/projectPersistence.js");
  equipment = (await load("digitalTwin/editor/api/equipmentAssetRepository.js")).equipmentAssetRepository;
  textures = (await load("digitalTwin/editor/api/textureAssetRepository.js")).textureAssetRepository;
});
after(async () => { await vite?.close(); Object.assign(globalThis, original); });

async function fixture() {
  const storage = { getItem: () => null, setItem() { throw Error("QuotaExceededError"); }, removeItem() { throw Error("No persistent writes"); } };
  const target = new EventTarget();
  target.localStorage = storage;
  target.location = { href: "http://localhost/editor" };
  target.history = { state: null };
  target.location = { href: "http://localhost/editor" };
  target.history = { state: null };
  globalThis.window = target;
  let requests = 0;
  globalThis.fetch = async () => { requests++; throw Error("backend offline"); };
  const layout = { version: 18, name: "Imported draft", savedAt: "2026-12-08T00:00:00Z",
    hierarchy: { nodes: [] }, observationWorkflow: { configured: false },
    equipmentAssetBindings: [{ assetId: "scan", sourceType: "UPLOAD" }],
    texture: { textureAssetId: "photo" }, future: { null: null, zero: 0, enabled: false },
    sensorBindings: [{ id: "sensor", calibrationConfirmationModel: "draft" }],
  };
  const zip = await files.encodeProjectZip({ format: "digital-twin-project", version: 2,
    project: { id: "original", serverProjectId: "do-not-inherit", savedRevision: 9, layout }, rois: [],
    assets: { equipment: [{ id: "scan", files: [{ name: "model.obj", blob: new Blob(["mesh-original"]) }] }],
      textures: [{ id: "photo", name: "photo.png", blob: new Blob(["texture-original"], { type: "image/png" }) }], custom: [] },
  }, () => {});
  const id = await bundle.importProjectBundle(zip, storage);
  return { id, storage, zip, requests: () => requests, target };
}

test("ZIP opens viewer/editor without backend, IndexedDB or writable localStorage; bytes and draft settings survive", async () => {
  const f = await fixture();
  try {
    const viewer = await loader.loadProjectForViewer(f.id, undefined, f.storage);
    assert.equal(viewer.sessionOnly, true);
    assert.equal(viewer.serverProjectId, undefined);
    assert.equal(projects.canOpenProjectViewer(viewer), true);
    projects.openProject(f.id, f.storage);
    const initial = await initialization.initializeLayout({ storage: session.getSessionStorage(f.storage) });
    assert.equal(initial.status, "SUCCESS");
    assert.deepEqual(initial.layout.future, { null: null, zero: 0, enabled: false });
    assert.equal(initial.layout.sensorBindings[0].calibrationConfirmationModel, "draft");
    const scan = await equipment.get(initial.layout.equipmentAssetBindings[0].assetId);
    const photo = await textures.get(initial.layout.texture.textureAssetId);
    assert.equal(await scan.files[0].blob.text(), "mesh-original");
    assert.equal(await photo.blob.text(), "texture-original");
    const archive = await bundle.createProjectAssetArchive(f.id, initial.layout);
    const decoded = await files.decodeProjectFile(archive, () => {});
    assert.equal(await decoded.assets.equipment[0].files[0].blob.text(), "mesh-original");
    assert.equal(f.requests(), 0);
    const unload = new Event("beforeunload", { cancelable: true });
    Object.defineProperty(unload, "returnValue", { value: "", writable: true });
    f.target.dispatchEvent(unload);
    assert.equal(unload.defaultPrevented, true);
    // A fresh page has no session map and reads only the persistent store.
    assert.equal(projects.readProjects({ ...f.storage }).projects.length, 0);
  } finally { projects.removeProject(f.id, f.storage); }
});

test("edits and new files remain in the session; switching and deleting do not leak into persistent projects", async () => {
  const f = await fixture();
  const another = await bundle.importProjectBundle(f.zip, f.storage);
  try {
    projects.openProject(f.id, f.storage);
    const storage = session.getSessionStorage(f.storage);
    const layout = JSON.parse(storage.getItem(initialization.LAYOUT_STORAGE_KEY));
    storage.setItem(initialization.LAYOUT_STORAGE_KEY, JSON.stringify({ ...layout, name: "Edited" }));
    await equipment.put({ id: "new-scan", files: [{ name: "new.obj", blob: new Blob(["new"]) }] });
    projects.openProject(another, f.storage);
    assert.equal(session.activeSessionProject(f.storage).layout.name, "Imported draft");
    projects.openProject(f.id, f.storage);
    assert.equal(session.activeSessionProject(f.storage).layout.name, "Edited");
    projects.removeProject(f.id, f.storage);
    assert.equal(session.sessionAsset("equipment", "new-scan"), undefined);
    assert.ok(session.getSessionProject(another, f.storage));
  } finally { projects.removeProject(another, f.storage); }
});

test("explicit save sends unchanged or edited data; failed save stays temporary and retry reconciles before newer edits", async () => {
  const f = await fixture();
  try {
    const writes = [];
    let remote, fail = true;
    const deps = { ...projects,
      uploadProjectAssets: async (_id, layout) => { assert.ok(await bundle.createProjectAssetArchive(f.id, layout)); return []; },
      createBackendProject: async () => ({ id: "server", externalProjectId: f.id, revision: 0 }),
      saveProjectConfiguration: async (id, layout, _signal, revision, assetManifest) => {
        writes.push(structuredClone(layout)); remote = { id, layout, revision: revision + 1, assetManifest };
        if (fail) throw Error("response lost after DB commit");
        return { projectId: id, revision: revision + 1 };
      },
      projectRequest: async () => ({ project: remote }),
    };
    const current = () => session.getSessionProject(f.id, f.storage);
    await assert.rejects(persistence.persistImportedProject(f.id, deps, { storage: f.storage, layout: current().layout }), /response lost/);
    assert.equal(writes[0].name, "Imported draft");
    assert.equal(session.isTemporaryProject(current()), true);
    assert.ok(current().pendingSave);
    session.updateSessionProject(f.id, { layout: { ...current().layout, name: "Changed after failure", savedAt: "later" } }, f.storage);
    fail = false;
    const saved = await persistence.persistImportedProject(f.id, deps, { storage: f.storage, layout: current().layout });
    assert.equal(saved.revision, 2);
    assert.deepEqual(writes.map((layout) => layout.name), ["Imported draft", "Changed after failure"]);
    assert.equal(session.isTemporaryProject(current()), false);
    assert.equal(current().pendingSave, null);
    assert.equal((await loader.loadProjectForViewer(f.id, undefined, f.storage)).storageMode, "SERVER");
    assert.equal(f.requests(), 0);
  } finally { projects.removeProject(f.id, f.storage); }
});

test("unfinished work exports and reimports offline without required names, sensor links or completed ROI rules", async () => {
  const f = await fixture();
  let restoredId;
  try {
    const project = session.getSessionProject(f.id, f.storage);
    const point = { id: "draft-point", equipmentId: null, name: "", localPosition: { x: 0, y: .5, z: 0 },
      measurements: [{ id: "value", sensorId: "", metric: "TEMPERATURE", rules: [{ operator: "gte", threshold: "" }] }] };
    const raw = { id: "draft-polygon", name: "", equipmentId: null, revision: 0 };
    const layout = { ...project.layout, name: "", observationPoints: [point], observationConfig: { observationPoints: [point] } };
    session.getSessionStorage(f.storage).setItem(projects.roiStorageKey(f.id), JSON.stringify([raw]));
    const zip = await bundle.exportProjectBundle({ ...project, layout }, { storage: f.storage });
    const decoded = await files.decodeProjectFile(zip, () => {});
    assert.equal(decoded.editingSnapshot, true);
    assert.equal(decoded.project.layout.name, "");
    assert.deepEqual(decoded.project.layout.observationPoints, [point]);
    assert.deepEqual(decoded.project.layout.importedRois, [raw]);
    restoredId = await bundle.importProjectBundle(zip, f.storage);
    const restored = session.getSessionProject(restoredId, f.storage);
    assert.equal(restored.layout.name, "");
    assert.deepEqual(restored.layout.observationPoints, [point]);
    assert.deepEqual(restored.layout.importedRois, [raw]);
    assert.equal(f.requests(), 0);
    assert.equal(restored.sessionOnly, true);
  } finally { projects.removeProject(f.id, f.storage); if (restoredId) projects.removeProject(restoredId, f.storage); }
});
