import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { Buffer } from "node:buffer";
import { createServer } from "vite";
import { createHash } from "node:crypto";
import { readProjectArchive } from "../src/features/portal/projects/projectArchive.js";
import { createSaveFailureReport } from "../src/features/portal/projects/projectSaveDiagnostics.js";

let vite, session, projects, bundle, files, loader, initialization, persistence, equipment, textures, exitSnapshot;
const original = Object.fromEntries(["window", "fetch", "BroadcastChannel"].map((key) => [key, globalThis[key]]));
before(async () => {
  globalThis.BroadcastChannel = undefined;
  vite = await createServer({ configFile: false, envDir: false, optimizeDeps: { noDiscovery: true, include: [] },
    define: { "import.meta.env.VITE_PROJECT_API_BASE": JSON.stringify("https://offline.invalid/api/v1") },
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } } });
  const load = (path) => vite.ssrLoadModule(`/src/features/${path}`);
  session = await load("portal/projects/projectSession.js");
  exitSnapshot = await load("portal/projects/editorExitSnapshot.js");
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

test("offline preview and export use edits while discard restores the original ZIP layout and files", async () => {
  const f = await fixture();
  let copyId;
  try {
    projects.openProject(f.id, f.storage);
    const original = session.activeSessionProject(f.storage).layout;
    const snapshot = exitSnapshot.captureEditorSnapshot(f.storage);
    const photoId = original.texture.textureAssetId;
    const photo = await textures.get(photoId);
    await textures.put({ ...photo, blob: new Blob(["updated"], { type: "image/png" }) });
    session.getSessionStorage(f.storage).setItem(initialization.LAYOUT_STORAGE_KEY, JSON.stringify({ ...original, name: "수정된 설비" }));
    const preview = await loader.loadProjectForViewer(f.id, undefined, f.storage);
    assert.equal(preview.layout.name, "수정된 설비");
    const zip = await bundle.exportProjectBundle(preview, { storage: f.storage });
    exitSnapshot.restoreEditorSnapshot(snapshot, f.storage);
    assert.deepEqual(session.activeSessionProject(f.storage).layout, original);
    assert.equal(await (await textures.get(photoId)).blob.text(), "texture-original");
    copyId = await bundle.importProjectBundle(zip, f.storage);
    projects.openProject(copyId, f.storage);
    const restored = session.activeSessionProject(f.storage).layout;
    assert.equal(restored.name, preview.layout.name);
    assert.equal(await (await textures.get(restored.texture.textureAssetId)).blob.text(), "updated");
    assert.equal(f.requests(), 0);
  } finally {
    projects.removeProject(f.id, f.storage);
    if (copyId) projects.removeProject(copyId, f.storage);
  }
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
    assert.equal(f.requests(), 0);
    globalThis.fetch = async (url) => {
      assert.equal(new URL(url).pathname, "/api/v1/projects/server");
      assert.equal(new URL(url).searchParams.get("mode"), "editor");
      return Response.json({ data: { project: { id: "server", revision: 3, assetManifest: [],
        layout: { version: 18, name: "Newer server save", hierarchy: { nodes: [] } } } } });
    };
    const latest = await loader.loadProjectForViewer(f.id, undefined, f.storage);
    assert.equal(latest.storageMode, "SERVER");
    assert.equal(latest.layout.name, "Newer server save");
    assert.equal(latest.revision, 3);
  } finally { projects.removeProject(f.id, f.storage); }
});

test("server edits reuse verified original files and replace same-size file edits", async () => {
  const { loadEditableProject } = await vite.ssrLoadModule("/src/features/portal/projects/projectEditApi.js");
  const { prepareRepresentativeImages } = await vite.ssrLoadModule("/src/features/portal/projects/projectRepresentativeImages.js");
  const { hasProjectEdits } = await vite.ssrLoadModule("/src/features/digitalTwin/editor/store/useProjectSaveVisibility.js");
  const storage = { getItem: () => null };
  globalThis.window = Object.assign(new EventTarget(), { localStorage: storage, location: { href: "http://localhost/editor" }, history: { state: null } });
  const image = "data:image/png;base64,YWJj";
  const prepared = await prepareRepresentativeImages({ version: 18, name: "A", hierarchy: { nodes: [] },
    equipmentAssetBindings: [{ assetId: "scan", sourceType: "UPLOAD" }], sensorBindings: [{ id: "s", angle: 0 }],
    texture: { textureAssetId: "photo" }, representativeImage: image });
  const assets = { equipment: [{ id: "scan", primaryFileName: "a.obj", files: [{ name: "a.obj", blob: new Blob(["original"]) }] }],
    textures: [...prepared.textures, { id: "photo", name: "a.png", blob: new Blob(["abc"]) }], custom: [] };
  const zip = await files.encodeProjectZip({ format: "digital-twin-assets", version: 2, projectId: "server", assets });
  const hash = async (blob) => createHash("sha256").update(new Uint8Array(await blob.arrayBuffer())).digest("hex");
  const reference = async (archive, id) => ({ kind: "NATIVE_BUNDLE", asset_id: id, archive_sha256: await hash(archive),
    manifest_sha256: await hash(await (await readProjectArchive(archive)).read("project.json")) });
  const original = await reference(zip, "existing");
  const writes = [];
  let draft;
  globalThis.fetch = async (url, { method = "GET", body } = {}) => {
    const path = new URL(url).pathname;
    if (method === "GET" && path.endsWith("/file")) return new Response(zip);
    if (method === "GET") return Response.json({ data: { project: { id: "server", revision: 7, layout: prepared.layout, assetManifest: [original] } } });
    writes.push(method + " " + path);
    if (path.endsWith("/project-assets")) return Response.json({ data: { asset: await reference(body.get("file"), "replacement") } });
    draft = JSON.parse(body);
    return Response.json({ data: { projectId: "server", revision: draft.baseRevision + 1 } });
  };
  for (const change of ["name", "sensor", "same-bytes", "model", "texture", "cover"]) {
    const saved = await loadEditableProject("server");
    projects.openRemoteProject("local", saved.layout, saved.revision, storage, "server", saved.sessionAssets);
    const next = structuredClone(saved.layout);
    next.savedAt = new Date().toISOString();
    next.hierarchy.selectedNodeId = "selection-only";
    assert.equal(hasProjectEdits(saved.layout, next), false);
    if (change === "name") next.name = "B";
    if (change === "sensor") next.sensorBindings[0].angle = 90;
    if (change === "same-bytes") {
      await textures.put({ ...assets.textures.at(-1), blob: new Blob(["abc"]) });
      await equipment.put({ ...assets.equipment[0], files: [{ name: "a.obj", blob: new Blob(["original"]) }] });
    }
    if (change === "model") await equipment.put({ ...assets.equipment[0], files: [{ name: "a.obj", blob: new Blob(["modified"]) }] });
    if (change === "texture") await textures.put({ ...assets.textures.at(-1), blob: new Blob(["xyz"]) });
    if (change === "cover") next.representativeImage = "data:image/png;base64,eHl6";
    const reuse = change === "name" || change === "sensor" || change === "same-bytes";
    if (change === "name" || change === "sensor") {
      assert.equal(hasProjectEdits(saved.layout, next), true);
      assert.equal(hasProjectEdits(saved.layout, { ...next, name: "A", sensorBindings: saved.layout.sensorBindings }), false);
    }
    session.updateSessionProject("local", { layout: next }, storage);
    writes.length = 0;
    await persistence.persistImportedProject("local", undefined, { storage, layout: next });
    assert.deepEqual(writes, [...(reuse ? [] : ["POST /api/v1/project-assets"]), "PUT /api/v1/projects/server/draft"], change);
    assert.equal(draft.baseRevision, 7);
    assert.equal(draft.layout.name, next.name);
    assert.equal(draft.layout.sensorBindings[0].angle, next.sensorBindings[0].angle);
    if (reuse) assert.deepEqual(draft.assetManifest, [original]);
    else assert.equal(draft.assetManifest[0].asset_id, "replacement");
    const confirmed = draft.assetManifest;
    const renamed = { ...next, name: "Second edit" };
    if (change === "same-bytes") await textures.put({ ...assets.textures.at(-1), blob: new Blob(["abc"]) });
    session.updateSessionProject("local", { layout: renamed }, storage);
    writes.length = 0;
    await persistence.persistImportedProject("local", undefined, { storage, layout: renamed });
    assert.deepEqual(writes, ["PUT /api/v1/projects/server/draft"], change);
    assert.equal(draft.baseRevision, 8);
    assert.deepEqual(draft.assetManifest, confirmed);
    session.removeSessionProject("local", storage);
  }
});

test("lost upload response reuses the original ZIP, both hashes and request UUID in the same tab", async () => {
  const f = await fixture();
  const attempts = [];
  const hash = async (blob) => createHash("sha256").update(new Uint8Array(await blob.arrayBuffer())).digest("hex");
  globalThis.fetch = async (url, { body }) => {
    assert.ok(url.endsWith("/project-assets"));
    const zip = body.get("file");
    const metadata = JSON.parse(body.get("metadata"));
    const manifest = await (await readProjectArchive(zip)).read("project.json");
    const archiveHash = await hash(zip), manifestHash = await hash(manifest);
    assert.equal(metadata.archive_sha256, archiveHash);
    attempts.push({ metadata, archiveHash, manifestHash });
    if (attempts.length === 1) throw new TypeError("lost upload response");
    return Response.json({ data: { asset: { kind: "NATIVE_BUNDLE", asset_id: "asset", archive_sha256: archiveHash, manifest_sha256: manifestHash } } });
  };
  const deps = { ...persistence.projectPersistenceDeps,
    createBackendProject: async () => ({ id: "server", externalProjectId: f.id, revision: 0 }),
    saveProjectConfiguration: async () => ({ projectId: "server", revision: 1 }),
  };
  try {
    await assert.rejects(persistence.persistImportedProject(f.id, deps, f), /lost upload response/);
    const pending = session.getPendingUpload(f.id, f.storage);
    assert.equal(pending.metadata.clientRequestId, attempts[0].metadata.clientRequestId);
    assert.equal(pending.metadata.manifestHash, attempts[0].manifestHash);
    // Rebuilding the ZIP would now fail because its model is unavailable.
    const id = session.getSessionProject(f.id, f.storage).layout.equipmentAssetBindings[0].assetId;
    session.removeSessionAsset("equipment", id);
    await persistence.persistImportedProject(f.id, deps, f);
    assert.deepEqual(attempts[1], attempts[0]);
    assert.equal(session.getPendingUpload(f.id, f.storage), undefined);
  } finally { projects.removeProject(f.id, f.storage); }
});

test("HTTP 413 preserves the imported files, reports limits and allows a corrected upload", async () => {
  const f = await fixture();
  const options = { storage: f.storage };
  globalThis.fetch = async () => Response.json({ request_id: "trace-413", error: {
    message: "원본 파일 용량 초과", details: { max_bytes: 2147483648 },
  } }, { status: 413 });
  try {
    await assert.rejects(persistence.persistImportedProject(f.id, undefined, options), (error) => {
      const report = createSaveFailureReport(error);
      assert.equal(report.status, 413);
      assert.equal(report.message, "원본 파일 용량 초과");
      assert.equal(report.requestId, "trace-413");
      assert.equal(report.limits.allowedBytes, 2147483648);
      assert.equal(report.limits.maxRequestBytes, 2148532224);
      assert.equal(report.clientRequestId, report.checkpoint.nativeUpload.clientRequestId);
      return true;
    });
    const project = session.getSessionProject(f.id, f.storage);
    assert.equal(session.isTemporaryProject(project), true);
    assert.equal(await (await textures.get(project.layout.texture.textureAssetId)).blob.text(), "texture-original");
    const { texture, ...layout } = project.layout;
    assert.ok(texture);
    session.updateSessionProject(f.id, { layout }, f.storage);
    const deps = { ...persistence.projectPersistenceDeps, uploadProjectAssets: async (id, next, signal, { retry }) => {
      assert.equal(retry, undefined);
      assert.deepEqual(next, layout);
      return [];
    }, createBackendProject: async () => ({ id: "server", externalProjectId: f.id, revision: 0 }),
    saveProjectConfiguration: async () => ({ projectId: "server", revision: 1 }) };
    await persistence.persistImportedProject(f.id, deps, options);
    assert.equal(session.getPendingUpload(f.id, f.storage), undefined);
  } finally { projects.removeProject(f.id, f.storage); }
});

test("ZIP member 422 keeps the original on retry but sends the edited files after correction", async () => {
  const f = await fixture();
  const attempts = [];
  globalThis.fetch = async (url, { body }) => {
    assert.ok(url.endsWith("/project-assets"));
    const zip = await readProjectArchive(body.get("file"));
    attempts.push({ metadata: JSON.parse(body.get("metadata")), paths: [...zip.entries.keys()] });
    return Response.json({ request_id: "trace-member", error: {
      code: "VALIDATION_FAILED", message: "ZIP member size limit",
      fields: [{ path: "display", message: "ZIP member size limit" }],
    } }, { status: 422 });
  };
  const save = () => persistence.persistImportedProject(f.id, undefined, { storage: f.storage });
  try {
    await assert.rejects(save(), (error) => {
      const report = createSaveFailureReport(error);
      assert.equal(report.status, 422);
      assert.equal(report.requestId, "trace-member");
      assert.equal(report.zipMemberLimit.maxMemberBytes, undefined);
      assert.match(report.zipMemberLimit.largestAttachment.path, /photo\.png$/);
      assert.equal(report.zipMemberLimit.largestAttachment.bytes, "texture-original".length);
      assert.match(report.hint, /개별 파일/);
      return true;
    });
    await assert.rejects(save(), /ZIP member size limit/);
    assert.deepEqual(attempts[1], attempts[0]);
    const { texture, ...layout } = session.getSessionProject(f.id, f.storage).layout;
    assert.equal(await (await textures.get(texture.textureAssetId)).blob.text(), "texture-original");
    session.updateSessionProject(f.id, { layout }, f.storage);
    await assert.rejects(save(), /ZIP member size limit/);
    assert.notEqual(attempts[2].metadata.clientRequestId, attempts[0].metadata.clientRequestId);
    assert.notEqual(attempts[2].metadata.archive_sha256, attempts[0].metadata.archive_sha256);
    assert.ok(!attempts[2].paths.some((path) => path.endsWith("photo.png")));
  } finally { projects.removeProject(f.id, f.storage); }
});

test("face images travel inside the exported project and relink on offline import", async () => {
  const f = await fixture();
  let restoredId;
  try {
    const project = session.getSessionProject(f.id, f.storage);
    projects.openProject(f.id, f.storage);
    // Keep this round-trip independent of the operator's editable sample folders.
    const source = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
    const sample = { id: "picked", name: "sample_cabinet.png", type: "image/png", blob: new Blob([source], { type: "image/png" }) };
    await textures.put(sample);
    const faceTextures = { FRONT: { textureAssetId: sample.id }, BACK: project.layout.texture, LEFT: { textureAssetId: sample.id } };
    const layout = { ...project.layout, equipmentByFloorId: { floor: [{ id: "cab", metadata: { faceTextures } }] } };
    delete layout.texture;
    const archive = await bundle.exportProjectBundle({ ...project, layout }, { storage: f.storage });
    const entries = (await readProjectArchive(archive)).entries;
    assert.equal([...entries.keys()].filter((name) => name.endsWith(sample.name)).length, 1);
    restoredId = await bundle.importProjectBundle(archive, f.storage);
    const restored = session.getSessionProject(restoredId, f.storage).layout.equipmentByFloorId.floor[0].metadata.faceTextures;
    assert.notEqual(restored.FRONT.textureAssetId, sample.id);
    assert.equal(restored.FRONT.textureAssetId, restored.LEFT.textureAssetId);
    const photo = await textures.get(restored.FRONT.textureAssetId);
    assert.ok(source.equals(new Uint8Array(await photo.blob.arrayBuffer())));
    assert.equal(await (await textures.get(restored.BACK.textureAssetId)).blob.text(), "texture-original");
    assert.equal(f.requests(), 0);
  } finally {
    if (restoredId) projects.removeProject(restoredId, f.storage);
    projects.removeProject(f.id, f.storage);
  }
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
