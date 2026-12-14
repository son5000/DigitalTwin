import assert from "node:assert/strict";
import test from "node:test";
import * as source from "../src/features/portal/projects/projectSession.js";
import * as viewer from "../src/features/portal/projects/projectSession.js?viewer";

test("a viewer tab receives the selected temporary project, its files and current ROI values", async () => {
  const storage = {};
  const viewerStorage = {};
  const project = { id: "selected", layout: { savedAt: "today" } };
  const assets = { equipment: [], textures: [{ id: "photo", blob: new Blob(["image"]) }], custom: [] };
  source.registerSessionProject(project, assets, storage);
  source.registerSessionProject({ id: "other", layout: {} }, { ...assets, textures: [{ id: "other-photo" }] }, storage);
  const roiKey = "digital-twin-rois-v1:selected";
  source.getSessionStorage(storage).setItem(roiKey, '["roi-1"]');
  const channel = crypto.randomUUID();
  const close = source.serveViewerSession(channel, storage);
  try {
    await viewer.receiveViewerSession(channel, project.id, new AbortController().signal, viewerStorage);
    assert.deepEqual(viewer.getSessionProject(project.id, viewerStorage).layout, project.layout);
    assert.equal(await viewer.sessionAsset("textures", "photo").blob.text(), "image");
    assert.equal(viewer.getSessionStorage(viewerStorage).getItem(roiKey), '["roi-1"]');
    assert.equal(viewer.sessionAsset("textures", "other-photo"), undefined);
    assert.equal(viewer.getSessionProject("other", viewerStorage), undefined);
  } finally {
    close();
  }
});
